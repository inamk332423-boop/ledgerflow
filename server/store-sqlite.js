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
  const DOCS = "CREATE TABLE IF NOT EXISTS docs (org TEXT NOT NULL DEFAULT '', coll TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, by_device TEXT, upd TEXT, PRIMARY KEY (org, coll, id))";
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    ${DOCS};
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, kind TEXT, role TEXT, token_hash TEXT UNIQUE, created TEXT, last_seen TEXT, revoked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, kind TEXT, role TEXT, expires INTEGER, used INTEGER NOT NULL DEFAULT 0, created_by TEXT);
    CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, coll TEXT, doc_id TEXT, mine TEXT, theirs TEXT, by_device TEXT, at TEXT, resolved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, device TEXT, text TEXT);
    CREATE TABLE IF NOT EXISTS orgs (id TEXT PRIMARY KEY, name TEXT, pin_salt TEXT, created TEXT);
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, org TEXT NOT NULL, name TEXT, mobile TEXT NOT NULL, email TEXT, role TEXT, perm TEXT, blocked INTEGER NOT NULL DEFAULT 0, pin_key TEXT, created TEXT, UNIQUE (org, mobile));
    CREATE INDEX IF NOT EXISTS users_mobile ON users (mobile);
    CREATE TABLE IF NOT EXISTS throttle (k TEXT PRIMARY KEY, v TEXT);
  `);
  /* databases made before company accounts: every old row belongs to the original company ('') */
  const hasColumn = (t, c) => db.prepare('PRAGMA table_info(' + t + ')').all().some((r) => r.name === c);
  if (!hasColumn('docs', 'org')) db.exec('BEGIN; ALTER TABLE docs RENAME TO docs_old; DROP INDEX IF EXISTS docs_seq; ' + DOCS + "; INSERT INTO docs (org,coll,id,rev,seq,deleted,data,by_device,upd) SELECT '',coll,id,rev,seq,deleted,data,by_device,upd FROM docs_old; DROP TABLE docs_old; COMMIT;");
  ['devices', 'codes', 'conflicts', 'events'].forEach((t) => { if (!hasColumn(t, 'org')) db.exec('ALTER TABLE ' + t + " ADD COLUMN org TEXT NOT NULL DEFAULT ''"); });
  if (!hasColumn('orgs', 'plan')) db.exec("ALTER TABLE orgs ADD COLUMN plan TEXT NOT NULL DEFAULT ''");
  if (!hasColumn('devices', 'user_id')) db.exec('ALTER TABLE devices ADD COLUMN user_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS docs_seq ON docs (org, seq)');
  const q = (sql) => db.prepare(sql);
  const now = () => new Date().toISOString();
  const doc = (r) => (r ? { coll: r.coll, id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, by: r.by_device, data: JSON.parse(r.data) } : null);
  const device = (d) => (d ? { org: d.org, userId: d.user_id || '', id: d.id, name: d.name, kind: d.kind, role: d.role, created: d.created, lastSeen: d.last_seen, revoked: !!d.revoked } : null);

  const user = (u) => (u ? { id: u.id, org: u.org, name: u.name, mobile: u.mobile, email: u.email, role: u.role, perm: JSON.parse(u.perm || '{}'), blocked: !!u.blocked, pinKey: u.pin_key } : null);

  /* everything that belongs to one company: the company id is fixed here, so no query can forget it */
  const scope = (org) => ({
    async getDoc(coll, id) { return doc(q('SELECT * FROM docs WHERE org=? AND coll=? AND id=?').get(org, coll, id)); },
    async putDoc(coll, id, data, deviceId, deleted) {
      const ex = q('SELECT rev FROM docs WHERE org=? AND coll=? AND id=?').get(org, coll, id);
      const rev = (ex ? ex.rev : 0) + 1, seq = await store.nextSeq();
      q('INSERT INTO docs(org,coll,id,rev,seq,deleted,data,by_device,upd) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(org,coll,id) DO UPDATE SET rev=excluded.rev, seq=excluded.seq, deleted=excluded.deleted, data=excluded.data, by_device=excluded.by_device, upd=excluded.upd')
        .run(org, coll, id, rev, seq, deleted ? 1 : 0, JSON.stringify(data), deviceId, now());
      return { rev, seq };
    },
    async paidSum(recordId, exceptId) {
      return Number(q("SELECT COALESCE(SUM(json_extract(data,'$.amount')),0) AS s FROM docs WHERE org=? AND coll='payments' AND deleted=0 AND json_extract(data,'$.recordId')=? AND id<>?").get(org, recordId, exceptId || '').s) || 0;
    },
    async numberTaken(coll, field, id, value) { return !!q(`SELECT 1 FROM docs WHERE org=? AND coll=? AND id<>? AND json_extract(data,'$.${field}')=?`).get(org, coll, id, value); },
    async numbersWithPrefix(coll, field, prefix) { return q(`SELECT json_extract(data,'$.${field}') AS n FROM docs WHERE org=? AND coll=? AND json_extract(data,'$.${field}') LIKE ?`).all(org, coll, prefix + '%').map((r) => String(r.n)); },
    async docsSince(since, limit) { return q('SELECT * FROM docs WHERE org=? AND seq>? ORDER BY seq LIMIT ?').all(org, since, limit).map(doc); },
    async listDevices() { return q('SELECT * FROM devices WHERE org=? ORDER BY created').all(org).map(device); },
    async revokeDevice(id) { q('UPDATE devices SET revoked=1 WHERE org=? AND id=?').run(org, id); },
    async insertCode(c) { q('INSERT INTO codes(org,code,kind,role,expires,created_by) VALUES(?,?,?,?,?,?)').run(org, c.code, c.kind, c.role, c.expires, c.createdBy); },
    async insertConflict(c) { q('INSERT INTO conflicts(org,id,coll,doc_id,mine,theirs,by_device,at) VALUES(?,?,?,?,?,?,?,?)').run(org, c.id, c.coll, c.docId, JSON.stringify(c.mine), JSON.stringify(c.theirs), c.device, now()); },
    async listConflicts() { return q('SELECT * FROM conflicts WHERE org=? AND resolved=0 ORDER BY at').all(org).map((r) => ({ id: r.id, coll: r.coll, docId: r.doc_id, mine: JSON.parse(r.mine), theirs: JSON.parse(r.theirs), device: r.by_device, at: r.at })); },
    async getConflict(id) { const r = q('SELECT * FROM conflicts WHERE org=? AND id=? AND resolved=0').get(org, id); return r ? { id: r.id, coll: r.coll, docId: r.doc_id, mine: JSON.parse(r.mine), theirs: JSON.parse(r.theirs) } : null; },
    async resolveConflict(id) { q('UPDATE conflicts SET resolved=1 WHERE org=? AND id=?').run(org, id); },
    async logEvent(deviceId, text) { q('INSERT INTO events(org,at,device,text) VALUES(?,?,?,?)').run(org, now(), deviceId || '', text); },
    async listEvents() { return q('SELECT id,at,device,text FROM events WHERE org=? ORDER BY id DESC LIMIT 100').all(org); },
    async listUsers() { return q('SELECT * FROM users WHERE org=? ORDER BY created').all(org).map(user); }
  });

  const store = {
    name: 'sqlite',
    org: scope,
    where: path.join(dataDir, 'ledgerflow.db'),
    async init() {},
    /* a consistent copy of the whole database, made while the server keeps running */
    async backup(dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.rmSync(dest, { force: true }); db.exec("VACUUM INTO '" + dest.replace(/'/g, "''") + "'"); },
    async close() { db.close(); },

    async metaGet(k) { const r = q('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : null; },
    async metaSet(k, v) { q('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v)); },
    async seqNow() { const r = q("SELECT v FROM meta WHERE k='seq'").get(); return r ? Number(r.v) : 0; },
    async nextSeq() { const s = (await store.seqNow()) + 1; await store.metaSet('seq', s); return s; },

    /* the "server set up with a setup code" mode: devices that belong to no company account */
    async adminExists() { return !!q("SELECT 1 FROM devices WHERE org='' AND role='admin' AND revoked=0").get(); },
    async insertDevice(d) { q('INSERT INTO devices(org,user_id,id,name,kind,role,token_hash,created,last_seen) VALUES(?,?,?,?,?,?,?,?,?)').run(d.org || '', d.userId || null, d.id, d.name, d.kind, d.role, d.tokenHash, now(), now()); },
    async deviceByToken(hash) { const d = q('SELECT * FROM devices WHERE token_hash=? AND revoked=0').get(hash); if (d) q('UPDATE devices SET last_seen=? WHERE id=?').run(now(), d.id); return device(d); },
    async takeCode(code) { /* one use only: returns the code row, or null if unknown or already used */
      const c = q('SELECT * FROM codes WHERE code=? AND used=0').get(code); if (!c) return null;
      q('UPDATE codes SET used=1 WHERE code=?').run(code); return { org: c.org, code: c.code, kind: c.kind, role: c.role, expires: c.expires };
    },

    /* ---- company accounts ---- */
    async insertOrg(o) { q('INSERT INTO orgs(id,name,pin_salt,created) VALUES(?,?,?,?)').run(o.id, o.name, o.pinSalt, now()); },
    async getOrg(id) { const o = q('SELECT * FROM orgs WHERE id=?').get(id); return o ? { id: o.id, name: o.name, pinSalt: o.pin_salt, plan: JSON.parse(o.plan || '{}') } : null; },
    async setPlan(id, plan) { q('UPDATE orgs SET plan=? WHERE id=?').run(JSON.stringify(plan || {}), id); },
    async listOrgs() { return q('SELECT * FROM orgs ORDER BY created').all().map((o) => ({ id: o.id, name: o.name, created: o.created, plan: JSON.parse(o.plan || '{}'), people: q('SELECT COUNT(*) AS n FROM users WHERE org=?').get(o.id).n, admin: (q("SELECT name,mobile FROM users WHERE org=? AND role='admin' ORDER BY created LIMIT 1").get(o.id) || {}) })); },
    async insertUser(u) { q('INSERT INTO users(id,org,name,mobile,email,role,perm,blocked,pin_key,created) VALUES(?,?,?,?,?,?,?,?,?,?)').run(u.id, u.org, u.name, u.mobile, u.email, u.role, JSON.stringify(u.perm || {}), u.blocked ? 1 : 0, u.pinKey, now()); },
    async getUser(id) { return user(q('SELECT * FROM users WHERE id=?').get(id)); },
    async usersByMobile(mobile) { return q('SELECT * FROM users WHERE mobile=? ORDER BY created').all(mobile).map(user); },
    async updateUser(u) { q('UPDATE users SET name=?, email=?, role=?, perm=?, blocked=?, pin_key=? WHERE id=?').run(u.name, u.email, u.role, JSON.stringify(u.perm || {}), u.blocked ? 1 : 0, u.pinKey, u.id); },
    async deleteUser(id) { q('DELETE FROM users WHERE id=?').run(id); },
    async revokeUserDevices(userId, exceptId) { q('UPDATE devices SET revoked=1 WHERE user_id=? AND id<>?').run(userId, exceptId || ''); },
    async getThrottle(k) { const r = q('SELECT v FROM throttle WHERE k=?').get(k); return r ? JSON.parse(r.v) : null; },
    async setThrottle(k, v) { q('INSERT INTO throttle(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v)); },

    /* all changes inside fn happen together or not at all */
    async transaction(fn) {
      db.exec('BEGIN');
      try { const out = await fn(store); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
  return store;
};
