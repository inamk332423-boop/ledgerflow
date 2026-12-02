'use strict';
/*
  SQLite storage (the default): one file in DATA_DIR, no setup. Every method returns a promise so the
  server can use SQLite and MongoDB the same way. All work here is synchronous inside, so a whole
  transaction finishes before another request can interleave.
*/
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

module.exports = function sqliteStore({ dataDir }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'ledgerflow.db'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, by_device TEXT, upd TEXT, PRIMARY KEY (coll, id));
    CREATE INDEX IF NOT EXISTS docs_seq ON docs (seq);
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, kind TEXT, role TEXT, token_hash TEXT UNIQUE, created TEXT, last_seen TEXT, revoked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, kind TEXT, role TEXT, expires INTEGER, used INTEGER NOT NULL DEFAULT 0, created_by TEXT);
    CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, coll TEXT, doc_id TEXT, mine TEXT, theirs TEXT, by_device TEXT, at TEXT, resolved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, device TEXT, text TEXT);
  `);
  const q = (sql) => db.prepare(sql);
  const now = () => new Date().toISOString();
  const doc = (r) => (r ? { coll: r.coll, id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, by: r.by_device, data: JSON.parse(r.data) } : null);
  const device = (d) => (d ? { id: d.id, name: d.name, kind: d.kind, role: d.role, created: d.created, lastSeen: d.last_seen, revoked: !!d.revoked } : null);

  const store = {
    name: 'sqlite',
    where: path.join(dataDir, 'ledgerflow.db'),
    async init() {},
    async close() { db.close(); },

    async metaGet(k) { const r = q('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : null; },
    async metaSet(k, v) { q('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v)); },
    async seqNow() { const r = q("SELECT v FROM meta WHERE k='seq'").get(); return r ? Number(r.v) : 0; },
    async nextSeq() { const s = (await store.seqNow()) + 1; await store.metaSet('seq', s); return s; },

    async getDoc(coll, id) { return doc(q('SELECT * FROM docs WHERE coll=? AND id=?').get(coll, id)); },
    async putDoc(coll, id, data, deviceId, deleted) {
      const ex = q('SELECT rev FROM docs WHERE coll=? AND id=?').get(coll, id);
      const rev = (ex ? ex.rev : 0) + 1, seq = await store.nextSeq();
      q('INSERT INTO docs(coll,id,rev,seq,deleted,data,by_device,upd) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(coll,id) DO UPDATE SET rev=excluded.rev, seq=excluded.seq, deleted=excluded.deleted, data=excluded.data, by_device=excluded.by_device, upd=excluded.upd')
        .run(coll, id, rev, seq, deleted ? 1 : 0, JSON.stringify(data), deviceId, now());
      return { rev, seq };
    },
    async paidSum(recordId, exceptId) {
      return Number(q("SELECT COALESCE(SUM(json_extract(data,'$.amount')),0) AS s FROM docs WHERE coll='payments' AND deleted=0 AND json_extract(data,'$.recordId')=? AND id<>?").get(recordId, exceptId || '').s) || 0;
    },
    async numberTaken(coll, field, id, value) { return !!q(`SELECT 1 FROM docs WHERE coll=? AND id<>? AND json_extract(data,'$.${field}')=?`).get(coll, id, value); },
    async numbersWithPrefix(coll, field, prefix) { return q(`SELECT json_extract(data,'$.${field}') AS n FROM docs WHERE coll=? AND json_extract(data,'$.${field}') LIKE ?`).all(coll, prefix + '%').map((r) => String(r.n)); },
    async docsSince(since, limit) { return q('SELECT * FROM docs WHERE seq>? ORDER BY seq LIMIT ?').all(since, limit).map(doc); },

    async adminExists() { return !!q("SELECT 1 FROM devices WHERE role='admin' AND revoked=0").get(); },
    async insertDevice(d) { q('INSERT INTO devices(id,name,kind,role,token_hash,created,last_seen) VALUES(?,?,?,?,?,?,?)').run(d.id, d.name, d.kind, d.role, d.tokenHash, now(), now()); },
    async deviceByToken(hash) { const d = q('SELECT * FROM devices WHERE token_hash=? AND revoked=0').get(hash); if (d) q('UPDATE devices SET last_seen=? WHERE id=?').run(now(), d.id); return device(d); },
    async listDevices() { return q('SELECT * FROM devices ORDER BY created').all().map(device); },
    async revokeDevice(id) { q('UPDATE devices SET revoked=1 WHERE id=?').run(id); },

    async insertCode(c) { q('INSERT INTO codes(code,kind,role,expires,created_by) VALUES(?,?,?,?,?)').run(c.code, c.kind, c.role, c.expires, c.createdBy); },
    async takeCode(code) { /* one use only: returns the code row, or null if unknown or already used */
      const c = q('SELECT * FROM codes WHERE code=? AND used=0').get(code); if (!c) return null;
      q('UPDATE codes SET used=1 WHERE code=?').run(code); return { code: c.code, kind: c.kind, role: c.role, expires: c.expires };
    },

    async insertConflict(c) { q('INSERT INTO conflicts(id,coll,doc_id,mine,theirs,by_device,at) VALUES(?,?,?,?,?,?,?)').run(c.id, c.coll, c.docId, JSON.stringify(c.mine), JSON.stringify(c.theirs), c.device, now()); },
    async listConflicts() { return q('SELECT * FROM conflicts WHERE resolved=0 ORDER BY at').all().map((r) => ({ id: r.id, coll: r.coll, docId: r.doc_id, mine: JSON.parse(r.mine), theirs: JSON.parse(r.theirs), device: r.by_device, at: r.at })); },
    async getConflict(id) { const r = q('SELECT * FROM conflicts WHERE id=? AND resolved=0').get(id); return r ? { id: r.id, coll: r.coll, docId: r.doc_id, mine: JSON.parse(r.mine), theirs: JSON.parse(r.theirs) } : null; },
    async resolveConflict(id) { q('UPDATE conflicts SET resolved=1 WHERE id=?').run(id); },

    async logEvent(deviceId, text) { q('INSERT INTO events(at,device,text) VALUES(?,?,?)').run(now(), deviceId || '', text); },
    async listEvents() { return q('SELECT * FROM events ORDER BY id DESC LIMIT 100').all(); },

    /* all changes inside fn happen together or not at all */
    async transaction(fn) {
      db.exec('BEGIN');
      try { const out = await fn(store); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
  return store;
};
