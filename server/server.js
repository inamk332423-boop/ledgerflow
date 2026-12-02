#!/usr/bin/env node
/*
  LedgerFlow sync server
  - One small Node program (Node 22.13+ , no npm packages) with a built-in SQLite database.
  - Phones and the office PC connector talk to it over HTTPS/HTTP with a per-device token.
  - It also serves the web app from ../www so staff can use it in a browser.
  Run:  node server/server.js        (see docs/LIVE-SYNC.md)
*/
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 8787;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const WWW = process.env.WWW_DIR || path.join(__dirname, '..', 'www');
const SERVE_APP = process.env.SERVE_APP !== '0' && fs.existsSync(WWW);
const MAX_BODY = 12 * 1024 * 1024;
const COLLS = ['contacts', 'receivables', 'payables', 'payments', 'expenses', 'team', 'settings', 'categories'];
const ADMIN_ONLY_COLLS = new Set(['team', 'settings', 'categories']);

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'ledgerflow.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, by_device TEXT, upd TEXT, PRIMARY KEY (coll, id));
  CREATE INDEX IF NOT EXISTS docs_seq ON docs (seq);
  CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, kind TEXT, role TEXT, token_hash TEXT UNIQUE, created TEXT, last_seen TEXT, revoked INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, kind TEXT, role TEXT, expires INTEGER, used INTEGER NOT NULL DEFAULT 0, created_by TEXT);
  CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, coll TEXT, doc_id TEXT, mine TEXT, theirs TEXT, by_device TEXT, at TEXT, resolved INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, device TEXT, text TEXT);
`);

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rid = (n = 9) => crypto.randomBytes(n).toString('hex');
const q = (sql) => db.prepare(sql);
const metaGet = (k) => { const r = q('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : null; };
const metaSet = (k, v) => q('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));
const nextSeq = () => { const s = Number(metaGet('seq') || 0) + 1; metaSet('seq', s); return s; };
const logEvent = (device, text) => q('INSERT INTO events(at,device,text) VALUES(?,?,?)').run(now(), device || '', text);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- first-run setup code ---------- */
if (!metaGet('server_id')) metaSet('server_id', rid(6));
if (!metaGet('setup_code')) metaSet('setup_code', process.env.SETUP_CODE || rid(4).toUpperCase().replace(/(.{4})(.{4})/, '$1-$2'));
const adminExists = () => !!q("SELECT 1 FROM devices WHERE role='admin' AND revoked=0").get();

/* ---------- documents ---------- */
const getDoc = (coll, id) => {
  const r = q('SELECT * FROM docs WHERE coll=? AND id=?').get(coll, id);
  return r ? { coll: r.coll, id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, data: JSON.parse(r.data), by: r.by_device } : null;
};
function putDoc(coll, id, data, device, deleted) {
  const ex = q('SELECT rev FROM docs WHERE coll=? AND id=?').get(coll, id);
  const rev = (ex ? ex.rev : 0) + 1, seq = nextSeq();
  q('INSERT INTO docs(coll,id,rev,seq,deleted,data,by_device,upd) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(coll,id) DO UPDATE SET rev=excluded.rev, seq=excluded.seq, deleted=excluded.deleted, data=excluded.data, by_device=excluded.by_device, upd=excluded.upd')
    .run(coll, id, rev, seq, deleted ? 1 : 0, JSON.stringify(data), device, now());
  return { rev, seq };
}
const paidSum = (recordId, exceptId) => Number(q("SELECT COALESCE(SUM(json_extract(data,'$.amount')),0) AS s FROM docs WHERE coll='payments' AND deleted=0 AND json_extract(data,'$.recordId')=? AND id<>?").get(recordId, exceptId || '').s) || 0;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/* give a new document a free number when two devices picked the same one (INV-0007 / RCPT-00012 ...) */
function uniqueNumber(coll, field, id, value) {
  const clash = q(`SELECT 1 FROM docs WHERE coll=? AND id<>? AND json_extract(data,'$.${field}')=?`).get(coll, id, value);
  if (!clash) return value;
  const m = String(value).match(/^(.*?)(\d+)$/); if (!m) return value + '-' + rid(2);
  const prefix = m[1], width = m[2].length;
  const rows = q(`SELECT json_extract(data,'$.${field}') AS n FROM docs WHERE coll=? AND json_extract(data,'$.${field}') LIKE ?`).all(coll, prefix + '%');
  let max = 0; rows.forEach((r) => { const mm = String(r.n).match(/(\d+)$/); if (mm) max = Math.max(max, Number(mm[1])); });
  return prefix + String(max + 1).padStart(width, '0');
}

/* ---------- applying one pushed change; returns a result for the device ---------- */
function applyChange(c, dev) {
  const { coll, id } = c;
  if (!COLLS.includes(coll) || typeof id !== 'string' || !id) return { coll, id, status: 'rejected', reason: 'Unknown record type.' };
  if (!c.data || typeof c.data !== 'object') return { coll, id, status: 'rejected', reason: 'Missing data.' };
  if (ADMIN_ONLY_COLLS.has(coll) && dev.role !== 'admin') return { coll, id, status: 'rejected', reason: 'Only an admin device can change team, settings and categories.' };
  const data = c.data;
  const ex = getDoc(coll, id);

  if (coll === 'payments') {
    if (ex) return same(ex.data, data) ? { coll, id, status: 'ok', rev: ex.rev } : { coll, id, status: 'rejected', reason: 'Payments cannot be changed once saved.' };
    const kind = data.kind === 'payables' ? 'payables' : data.kind === 'receivables' ? 'receivables' : null;
    const rec = kind && getDoc(kind, data.recordId);
    if (!rec) return { coll, id, status: 'rejected', reason: 'The invoice or bill for this payment is not on the server.' };
    const amount = round2(data.amount);
    if (!(amount > 0)) return { coll, id, status: 'rejected', reason: 'Amount must be greater than zero.' };
    const pending = round2(rec.data.total - paidSum(data.recordId, id));
    if (amount > pending + 0.001) return { coll, id, status: 'rejected', reason: 'More than the pending balance (' + pending + ').' };
    const fixed = Object.assign({}, data, { amount });
    if (fixed.no) fixed.no = uniqueNumber('payments', 'no', id, fixed.no);
    const w = putDoc(coll, id, fixed, dev.id, false);
    return { coll, id, status: 'ok', rev: w.rev, data: same(fixed, data) ? undefined : fixed };
  }

  if (coll === 'receivables' || coll === 'payables') {
    const total = round2(data.total);
    if (!(total > 0)) return { coll, id, status: 'rejected', reason: 'Total must be greater than zero.' };
    if (!data.contactId) return { coll, id, status: 'rejected', reason: 'Choose a contact.' };
    const paid = paidSum(id);
    if (total < paid - 0.001) return { coll, id, status: 'rejected', reason: 'Total is below the payments already recorded (' + round2(paid) + ').', rev: ex && ex.rev, data: ex && ex.data };
  }

  if (ex) {
    if (same(ex.data, data) && !ex.deleted) return { coll, id, status: 'ok', rev: ex.rev };
    if ((c.baseRev || 0) !== ex.rev) {
      q('INSERT INTO conflicts(id,coll,doc_id,mine,theirs,by_device,at) VALUES(?,?,?,?,?,?,?)').run(rid(6), coll, id, JSON.stringify(data), JSON.stringify(ex.data), dev.id, now());
      logEvent(dev.id, 'Conflict on ' + coll + ' ' + id);
      return { coll, id, status: 'conflict', rev: ex.rev, data: ex.data };
    }
  }
  let out = data;
  if ((coll === 'receivables' || coll === 'payables') && data.doc) {
    const doc = uniqueNumber(coll, 'doc', id, data.doc);
    if (doc !== data.doc) out = Object.assign({}, data, { doc });
  }
  const w = putDoc(coll, id, out, dev.id, !!c.deleted);
  return { coll, id, status: 'ok', rev: w.rev, data: out === data ? undefined : out };
}

/* ---------- http helpers ---------- */
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((ok, fail) => {
    const chunks = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > MAX_BODY) { fail(Object.assign(new Error('Request too large.'), { code: 413 })); req.destroy(); } else chunks.push(d); });
    req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { fail(Object.assign(new Error('Bad JSON.'), { code: 400 })); } });
    req.on('error', fail);
  });
}
const tries = new Map();
function limited(ip) {
  const t = Date.now(), list = (tries.get(ip) || []).filter((x) => t - x < 60000);
  list.push(t); tries.set(ip, list); return list.length > 10;
}
function auth(req) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tok) return null;
  const d = q('SELECT * FROM devices WHERE token_hash=? AND revoked=0').get(sha(tok));
  if (d) q('UPDATE devices SET last_seen=? WHERE id=?').run(now(), d.id);
  return d || null;
}
const publicDevice = (d) => ({ id: d.id, name: d.name, kind: d.kind, role: d.role, created: d.created, lastSeen: d.last_seen, revoked: !!d.revoked });

/* ---------- API ---------- */
async function api(req, res, url) {
  const route = req.method + ' ' + url.pathname;
  const ip = req.socket.remoteAddress || '';

  if (route === 'GET /api/health') return send(res, 200, { ok: true, app: 'ledgerflow-sync', seq: Number(metaGet('seq') || 0), needsSetup: !adminExists(), serverId: metaGet('server_id'), time: now() });

  if (route === 'POST /api/setup') {
    if (limited(ip)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const b = await readBody(req);
    if (adminExists()) return send(res, 403, { error: 'This server is already set up. Ask the admin for a pairing code.' });
    const a = Buffer.from(String(b.setupCode || '').trim().toUpperCase()), e = Buffer.from(String(metaGet('setup_code')).toUpperCase());
    if (a.length !== e.length || !crypto.timingSafeEqual(a, e)) return send(res, 401, { error: 'Wrong setup code.' });
    const token = rid(24), id = rid(5);
    q('INSERT INTO devices(id,name,kind,role,token_hash,created,last_seen) VALUES(?,?,?,?,?,?,?)').run(id, String(b.name || 'Admin phone').slice(0, 60), 'app', 'admin', sha(token), now(), now());
    logEvent(id, 'Server set up by first admin device');
    return send(res, 200, { token, deviceId: id, role: 'admin', kind: 'app' });
  }

  if (route === 'POST /api/pair') {
    if (limited(ip)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const b = await readBody(req);
    const code = String(b.code || '').trim().toUpperCase();
    const c = q('SELECT * FROM codes WHERE code=? AND used=0').get(code);
    if (!c || c.expires < Date.now()) return send(res, 401, { error: 'That pairing code is wrong or has expired.' });
    q('UPDATE codes SET used=1 WHERE code=?').run(code);
    const token = rid(24), id = rid(5);
    q('INSERT INTO devices(id,name,kind,role,token_hash,created,last_seen) VALUES(?,?,?,?,?,?,?)').run(id, String(b.name || c.kind).slice(0, 60), c.kind, c.role, sha(token), now(), now());
    logEvent(id, 'Paired as ' + c.kind + ' (' + c.role + ')');
    return send(res, 200, { token, deviceId: id, role: c.role, kind: c.kind });
  }

  const dev = auth(req);
  if (!dev) return send(res, 401, { error: 'Not signed in to the server. Pair this device again.' });
  const isAdmin = dev.role === 'admin';

  if (route === 'GET /api/me') return send(res, 200, { device: publicDevice(dev), seq: Number(metaGet('seq') || 0) });

  if (route === 'GET /api/state') {
    const since = Number(url.searchParams.get('since') || 0), limit = Math.min(500, Number(url.searchParams.get('limit') || 200));
    const rows = q('SELECT * FROM docs WHERE seq>? ORDER BY seq LIMIT ?').all(since, limit + 1);
    const more = rows.length > limit; const page = rows.slice(0, limit);
    const seq = page.length ? page[page.length - 1].seq : since;
    return send(res, 200, { seq: more ? seq : Math.max(seq, Number(metaGet('seq') || 0)), more, changes: page.map((r) => ({ coll: r.coll, id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, by: r.by_device, data: JSON.parse(r.data) })) });
  }

  if (route === 'POST /api/push') {
    const b = await readBody(req);
    const changes = Array.isArray(b.changes) ? b.changes : [];
    const results = [];
    db.exec('BEGIN');
    try { for (const c of changes) results.push(applyChange(c, dev)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    results.filter((r) => r.status === 'rejected').forEach((r) => logEvent(dev.id, 'Rejected ' + r.coll + ' ' + r.id + ': ' + r.reason));
    return send(res, 200, { results, seq: Number(metaGet('seq') || 0) });
  }

  if (!isAdmin) return send(res, 403, { error: 'Only an admin device can do that.' });

  if (route === 'POST /api/codes') {
    const b = await readBody(req);
    const kinds = { phone: ['app', 'device'], 'admin-phone': ['app', 'admin'], connector: ['connector', 'connector'] };
    const k = kinds[b.kind]; if (!k) return send(res, 400, { error: 'Choose phone, admin-phone or connector.' });
    const code = (rid(2) + '-' + rid(2)).toUpperCase(), expires = Date.now() + 15 * 60 * 1000;
    q('INSERT INTO codes(code,kind,role,expires,created_by) VALUES(?,?,?,?,?)').run(code, k[0], k[1], expires, dev.id);
    return send(res, 200, { code, kind: b.kind, expires: new Date(expires).toISOString() });
  }
  if (route === 'GET /api/devices') return send(res, 200, { devices: q('SELECT * FROM devices ORDER BY created').all().map(publicDevice) });
  if (req.method === 'DELETE' && url.pathname.startsWith('/api/devices/')) {
    const id = url.pathname.split('/').pop();
    if (id === dev.id) return send(res, 400, { error: 'You cannot revoke the device you are using.' });
    q('UPDATE devices SET revoked=1 WHERE id=?').run(id); logEvent(dev.id, 'Revoked device ' + id);
    return send(res, 200, { ok: true });
  }
  if (route === 'GET /api/conflicts') {
    const rows = q('SELECT * FROM conflicts WHERE resolved=0 ORDER BY at').all();
    return send(res, 200, { conflicts: rows.map((r) => ({ id: r.id, coll: r.coll, docId: r.doc_id, mine: JSON.parse(r.mine), theirs: JSON.parse(r.theirs), device: r.by_device, at: r.at })) });
  }
  if (req.method === 'POST' && url.pathname.startsWith('/api/conflicts/')) {
    const id = url.pathname.split('/').pop(), b = await readBody(req);
    const c = q('SELECT * FROM conflicts WHERE id=? AND resolved=0').get(id);
    if (!c) return send(res, 404, { error: 'Conflict not found.' });
    if (b.keep === 'mine') putDoc(c.coll, c.doc_id, JSON.parse(c.mine), dev.id, false);
    q('UPDATE conflicts SET resolved=1 WHERE id=?').run(id); logEvent(dev.id, 'Resolved conflict ' + id + ' keeping ' + (b.keep === 'mine' ? 'the changed copy' : 'the server copy'));
    return send(res, 200, { ok: true });
  }
  if (route === 'GET /api/events') return send(res, 200, { events: q('SELECT * FROM events ORDER BY id DESC LIMIT 100').all() });

  return send(res, 404, { error: 'Unknown request.' });
}

/* ---------- serve the web app (so phones can also use it in a browser) ---------- */
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.traineddata': 'application/octet-stream', '.txt': 'text/plain' };
function serveStatic(req, res, url) {
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([\\/]\.\.)+/, '');
  if (p.endsWith(path.sep) || p === '') p = path.join(p, 'index.html');
  const f = path.join(WWW, p);
  if (!f.startsWith(WWW)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, d) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 204, {});
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (SERVE_APP && req.method === 'GET') return serveStatic(req, res, url);
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    const code = e && e.code && Number.isInteger(e.code) ? e.code : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) send(res, code, { error: code === 500 ? 'Server error.' : e.message });
  }
});

server.listen(PORT, () => {
  console.log('LedgerFlow sync server listening on port ' + PORT + (SERVE_APP ? ' (web app served too)' : ''));
  console.log('Data folder: ' + DATA_DIR);
  if (!adminExists()) console.log('FIRST-TIME SETUP CODE: ' + metaGet('setup_code') + '   (enter it in the app: More > Live Sync)');
});
module.exports = server;
