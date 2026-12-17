#!/usr/bin/env node
/*
  LedgerFlow sync server
  - One small Node program (Node 22.13+). Data goes to a built-in SQLite file by default, or to MongoDB
    (for example a free MongoDB Atlas cluster) when the MONGODB_URI environment variable is set.
  - Phones and the office PC connector talk to it over HTTPS/HTTP with a per-device token.
  - It also serves the web app from ../www so staff can use it in a browser.
  Run:  node server/server.js        (see docs/LIVE-SYNC.md and docs/MONGODB.md)
*/
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/* settings can live in server/.env (KEY=value lines, never committed); real environment variables win over it */
if (process.env.LF_ENV_FILE !== 'none') { try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (e) { /* no .env file: fine */ } } /* the tests turn this off so they can never touch your real database */

const PORT = Number(process.env.PORT) || 8787;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const WWW = process.env.WWW_DIR || path.join(__dirname, '..', 'www');
const SERVE_APP = process.env.SERVE_APP !== '0' && fs.existsSync(WWW);
const MAX_BODY = 12 * 1024 * 1024;
const accounts = require('./accounts');
const sms = require('./sms')();
const COLLS = ['contacts', 'receivables', 'payables', 'payments', 'expenses', 'team', 'settings', 'categories'];
const ADMIN_ONLY_COLLS = new Set(['team', 'settings', 'categories']);

/* where the data lives: MongoDB when MONGODB_URI is set, otherwise a SQLite file in DATA_DIR */
const store = process.env.MONGODB_URI
  ? require('./store-mongo')({
    driver: process.env.MONGODB_DRIVER ? require(path.resolve(process.env.MONGODB_DRIVER)) : require('mongodb'), /* MONGODB_DRIVER is only used by the automated tests */
    uri: process.env.MONGODB_URI,
    dbName: process.env.MONGODB_DB || 'ledgerflow'
  })
  : require('./store-sqlite')({ dataDir: DATA_DIR });

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rid = (n = 9) => crypto.randomBytes(n).toString('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/* give a new document a free number when two devices picked the same one (INV-0007 / RCPT-00012 ...) */
async function uniqueNumber(tx, coll, field, id, value) {
  if (!(await tx.numberTaken(coll, field, id, value))) return value;
  const m = String(value).match(/^(.*?)(\d+)$/); if (!m) return value + '-' + rid(2);
  const prefix = m[1], width = m[2].length;
  let max = 0; (await tx.numbersWithPrefix(coll, field, prefix)).forEach((n) => { const mm = String(n).match(/(\d+)$/); if (mm) max = Math.max(max, Number(mm[1])); });
  return prefix + String(max + 1).padStart(width, '0');
}

/* ---------- applying one pushed change; returns a result for the device ---------- */
async function applyChange(tx, c, dev) {
  const { coll, id } = c;
  if (!COLLS.includes(coll) || typeof id !== 'string' || !id) return { coll, id, status: 'rejected', reason: 'Unknown record type.' };
  if (!c.data || typeof c.data !== 'object') return { coll, id, status: 'rejected', reason: 'Missing data.' };
  if (coll === 'team' && dev.org) return { coll, id, status: 'rejected', reason: 'People are managed in Team & access.' };
  if (ADMIN_ONLY_COLLS.has(coll) && dev.role !== 'admin') return { coll, id, status: 'rejected', reason: 'Only an admin device can change team, settings and categories.' };
  const data = c.data;
  const ex = await tx.getDoc(coll, id);

  if (coll === 'payments') {
    if (ex) return same(ex.data, data) ? { coll, id, status: 'ok', rev: ex.rev } : { coll, id, status: 'rejected', reason: 'Payments cannot be changed once saved.' };
    const kind = data.kind === 'payables' ? 'payables' : data.kind === 'receivables' ? 'receivables' : null;
    const rec = kind && await tx.getDoc(kind, data.recordId);
    if (!rec) return { coll, id, status: 'rejected', reason: 'The invoice or bill for this payment is not on the server.' };
    const amount = round2(data.amount);
    if (!(amount > 0)) return { coll, id, status: 'rejected', reason: 'Amount must be greater than zero.' };
    const pending = round2(rec.data.total - await tx.paidSum(data.recordId, id));
    if (amount > pending + 0.001) return { coll, id, status: 'rejected', reason: 'More than the pending balance (' + pending + ').' };
    const fixed = Object.assign({}, data, { amount });
    if (fixed.no) fixed.no = await uniqueNumber(tx, 'payments', 'no', id, fixed.no);
    const w = await tx.putDoc(coll, id, fixed, dev.id, false);
    return { coll, id, status: 'ok', rev: w.rev, data: same(fixed, data) ? undefined : fixed };
  }

  if (coll === 'receivables' || coll === 'payables') {
    const total = round2(data.total);
    if (!(total > 0)) return { coll, id, status: 'rejected', reason: 'Total must be greater than zero.' };
    if (!data.contactId) return { coll, id, status: 'rejected', reason: 'Choose a contact.' };
    const paid = await tx.paidSum(id);
    if (total < paid - 0.001) return { coll, id, status: 'rejected', reason: 'Total is below the payments already recorded (' + round2(paid) + ').', rev: ex && ex.rev, data: ex && ex.data };
  }

  if (ex) {
    if (same(ex.data, data) && !ex.deleted) return { coll, id, status: 'ok', rev: ex.rev };
    if ((c.baseRev || 0) !== ex.rev) {
      await tx.insertConflict({ id: rid(6), coll, docId: id, mine: data, theirs: ex.data, device: dev.id });
      await tx.logEvent(dev.id, 'Conflict on ' + coll + ' ' + id);
      return { coll, id, status: 'conflict', rev: ex.rev, data: ex.data };
    }
  }
  let out = data;
  if ((coll === 'receivables' || coll === 'payables') && data.doc) {
    const doc = await uniqueNumber(tx, coll, 'doc', id, data.doc);
    if (doc !== data.doc) out = Object.assign({}, data, { doc });
  }
  const w = await tx.putDoc(coll, id, out, dev.id, !!c.deleted);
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
function limited(ip, max = 10) {
  const t = Date.now(), list = (tries.get(ip) || []).filter((x) => t - x < 60000);
  list.push(t); tries.set(ip, list); return list.length > max;
}
async function auth(req) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const dev = tok ? await store.deviceByToken(sha(tok)) : null;
  if (!dev || !dev.userId) return dev;
  const u = await store.getUser(dev.userId); /* a signed-in person: role and blocked state are read fresh every time */
  if (!u || u.blocked || u.org !== dev.org) return null;
  dev.role = u.role === 'admin' ? 'admin' : 'device';
  return dev;
}
const account = accounts({ store, send, readBody, limited, sha, rid, sms });

/* ---------- API ---------- */
async function api(req, res, url) {
  const route = req.method + ' ' + url.pathname;
  const ip = req.socket.remoteAddress || '';

  if (route === 'GET /api/health') return send(res, 200, { ok: true, app: 'ledgerflow-sync', seq: await store.seqNow(), needsSetup: !(await store.adminExists()), accounts: true, otp: sms.enabled, serverId: await store.metaGet('server_id'), backedUp: (await store.metaGet('last_backup')) || null, time: now() });

  if (route === 'POST /api/setup') {
    if (limited(ip)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const b = await readBody(req);
    if (await store.adminExists()) return send(res, 403, { error: 'This server is already set up. Ask the admin for a pairing code.' });
    const a = Buffer.from(String(b.setupCode || '').trim().toUpperCase()), e = Buffer.from(String(await store.metaGet('setup_code')).toUpperCase());
    if (a.length !== e.length || !crypto.timingSafeEqual(a, e)) return send(res, 401, { error: 'Wrong setup code.' });
    const token = rid(24), id = rid(5);
    await store.insertDevice({ id, name: String(b.name || 'Admin phone').slice(0, 60), kind: 'app', role: 'admin', tokenHash: sha(token) });
    await store.org('').logEvent(id, 'Server set up by first admin device');
    return send(res, 200, { token, deviceId: id, role: 'admin', kind: 'app' });
  }

  if (route === 'POST /api/pair') {
    if (limited(ip)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const b = await readBody(req);
    const code = String(b.code || '').trim().toUpperCase();
    const c = await store.takeCode(code);
    if (!c || c.expires < Date.now()) return send(res, 401, { error: 'That pairing code is wrong or has expired.' });
    const token = rid(24), id = rid(5);
    await store.insertDevice({ org: c.org, id, name: String(b.name || c.kind).slice(0, 60), kind: c.kind, role: c.role, tokenHash: sha(token) });
    await store.org(c.org).logEvent(id, 'Paired as ' + c.kind + ' (' + c.role + ')');
    return send(res, 200, { token, deviceId: id, role: c.role, kind: c.kind });
  }

  if (await account.open(route, req, res, ip)) return;

  const dev = await auth(req);
  if (!dev) return send(res, 401, { error: 'Not signed in to the server. Log in or pair this device again.' });
  const co = store.org(dev.org); /* this device can only ever reach its own company */
  if (await account.signedIn(route, req, res, url, dev)) return;
  const isAdmin = dev.role === 'admin';

  if (route === 'GET /api/me') return send(res, 200, { device: dev, seq: await store.seqNow() });

  if (route === 'GET /api/state') {
    const since = Number(url.searchParams.get('since') || 0), limit = Math.min(500, Number(url.searchParams.get('limit') || 200));
    const rows = await co.docsSince(since, limit + 1);
    const more = rows.length > limit; const page = rows.slice(0, limit);
    const seq = page.length ? page[page.length - 1].seq : since;
    return send(res, 200, { seq: more ? seq : Math.max(seq, await store.seqNow()), more, changes: page.map((r) => ({ coll: r.coll, id: r.id, rev: r.rev, seq: r.seq, deleted: r.deleted, by: r.by, data: r.data })) });
  }

  if (route === 'POST /api/push') {
    const b = await readBody(req);
    const changes = Array.isArray(b.changes) ? b.changes : [];
    const results = await store.transaction(async (tx) => {
      const out = []; /* built fresh each time: MongoDB may run this function again after a conflict */
      const t = tx.org(dev.org);
      for (const c of changes) out.push(await applyChange(t, c, dev));
      for (const r of out) if (r.status === 'rejected') await t.logEvent(dev.id, 'Rejected ' + r.coll + ' ' + r.id + ': ' + r.reason);
      return out;
    });
    return send(res, 200, { results, seq: await store.seqNow() });
  }

  if (!isAdmin) return send(res, 403, { error: 'Only an admin device can do that.' });

  if (route === 'POST /api/codes') {
    const b = await readBody(req);
    if (dev.org && b.kind === 'connector' && !(await account.isPremium(dev.org))) return send(res, 402, { error: 'Connecting the office computer is a Premium feature. Ask ' + (process.env.UPGRADE_CONTACT || 'the LedgerFlow owner') + ' to upgrade your company.' });
    const kinds = { phone: ['app', 'device'], 'admin-phone': ['app', 'admin'], connector: ['connector', 'connector'] };
    const k = kinds[b.kind]; if (!k) return send(res, 400, { error: 'Choose phone, admin-phone or connector.' });
    if (dev.org && b.kind !== 'connector') return send(res, 400, { error: 'Add people in Team & access. They log in with their mobile number and PIN.' });
    const code = (rid(2) + '-' + rid(2)).toUpperCase(), expires = Date.now() + 15 * 60 * 1000;
    await co.insertCode({ code, kind: k[0], role: k[1], expires, createdBy: dev.id });
    return send(res, 200, { code, kind: b.kind, expires: new Date(expires).toISOString() });
  }
  if (route === 'GET /api/devices') return send(res, 200, { devices: await co.listDevices() });
  if (req.method === 'DELETE' && url.pathname.startsWith('/api/devices/')) {
    const id = url.pathname.split('/').pop();
    if (id === dev.id) return send(res, 400, { error: 'You cannot revoke the device you are using.' });
    await co.revokeDevice(id); await co.logEvent(dev.id, 'Revoked device ' + id);
    return send(res, 200, { ok: true });
  }
  if (route === 'GET /api/conflicts') return send(res, 200, { conflicts: await co.listConflicts() });
  if (req.method === 'POST' && url.pathname.startsWith('/api/conflicts/')) {
    const id = url.pathname.split('/').pop(), b = await readBody(req);
    const found = await co.getConflict(id);
    if (!found) return send(res, 404, { error: 'Conflict not found.' });
    await store.transaction(async (tx) => {
      const t = tx.org(dev.org);
      if (b.keep === 'mine') await t.putDoc(found.coll, found.docId, found.mine, dev.id, false);
      await t.resolveConflict(id);
      await t.logEvent(dev.id, 'Resolved conflict ' + id + ' keeping ' + (b.keep === 'mine' ? 'the changed copy' : 'the server copy'));
    });
    return send(res, 200, { ok: true });
  }
  if (route === 'GET /api/events') return send(res, 200, { events: await co.listEvents() });

  return send(res, 404, { error: 'Unknown request.' });
}

/* ---------- serve the web app (so phones can also use it in a browser) ---------- */
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.traineddata': 'application/octet-stream', '.txt': 'text/plain' };
function serveStatic(req, res, url) {
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([\\/]\.\.)+/, '');
  if (p.endsWith(path.sep) || p === '') p = path.join(p, 'index.html');
  const f = path.join(WWW, p);
  if (!f.startsWith(WWW)) { res.writeHead(403); return res.end(); }
  const type = types[path.extname(f)] || 'application/octet-stream';
  fs.stat(f, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    /* video and big files are sent in pieces when the player asks for a range (iPhones will not play a video without this) */
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let a = m[1] === '' ? Math.max(0, st.size - Number(m[2])) : Number(m[1]), b = m[1] === '' || m[2] === '' ? st.size - 1 : Math.min(Number(m[2]), st.size - 1);
      if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': 'bytes ' + a + '-' + b + '/' + st.size, 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(f, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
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

(async () => {
  await store.init();
  if (!(await store.metaGet('server_id'))) await store.metaSet('server_id', rid(6));
  if (!(await store.metaGet('setup_code'))) await store.metaSet('setup_code', process.env.SETUP_CODE || rid(4).toUpperCase().replace(/(.{4})(.{4})/, '$1-$2'));
  /* automatic copies of the database (SQLite): at start and every few hours, the newest ones are kept. MongoDB keeps its own backups (Atlas). */
  const BACKUP_DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups'), BACKUP_EVERY = (Number(process.env.BACKUP_EVERY_HOURS) || 6) * 3600e3, BACKUP_KEEP = Number(process.env.BACKUP_KEEP) || 60;
  async function backupNow() {
    if (!store.backup) return;
    try {
      const d = new Date(), pad = (n) => String(n).padStart(2, '0'), name = 'ledgerflow-' + d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + '-' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '.db';
      await store.backup(path.join(BACKUP_DIR, name)); await store.metaSet('last_backup', d.toISOString());
      const old = fs.readdirSync(BACKUP_DIR).filter((f) => /^ledgerflow-\d{8}-\d{4}\.db$/.test(f)).sort().slice(0, -BACKUP_KEEP);
      old.forEach((f) => fs.rmSync(path.join(BACKUP_DIR, f), { force: true }));
    } catch (e) { console.error('Backup failed: ' + (e && e.message || e)); }
  }
  if (store.backup && process.env.BACKUPS !== 'off') {
    const last = Date.parse((await store.metaGet('last_backup')) || '') || 0;
    if (Date.now() - last > BACKUP_EVERY / 2) backupNow();
    setInterval(backupNow, BACKUP_EVERY).unref();
  }
  server.listen(PORT, async () => {
    console.log('LedgerFlow sync server listening on port ' + PORT + (SERVE_APP ? ' (web app served too)' : ''));
    console.log('Data: ' + store.where);
    console.log('OWNER KEY (for the Premium page, /owner.html): ' + (await account.ownerKey()));
    if (!(await store.adminExists())) console.log('FIRST-TIME SETUP CODE: ' + (await store.metaGet('setup_code')) + '   (enter it in the app: More > Live Sync)');
  });
})().catch((e) => {
  console.error('Could not start: ' + (e && e.message || e));
  if (store.name === 'mongodb') console.error('Check: the password in MONGODB_URI (special characters must be URL-encoded), and in MongoDB Atlas > Network Access that this server is allowed. See docs/MONGODB.md.');
  process.exit(1);
});
module.exports = server;
