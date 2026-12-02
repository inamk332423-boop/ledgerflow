#!/usr/bin/env node
/*
  LedgerFlow desktop connector - runs on an always-on office PC.
  Every cycle it
    1. downloads what changed on the server (phones),
    2. sends what changed in the desktop accounting data to the server,
    3. writes what the phones created into the desktop side (CSV files to import, or database rows).
  Usage:
    node connector.js pair --server https://your-server --code XXXX-XXXX [--name "Office PC"]
    node connector.js --test --once     look only: logs what it would do and writes nothing
    node connector.js                   run for real (every intervalSec seconds)
  Options: --config path/to/config.json
*/
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { FIELDS, normalize, sig, log } = require('./lib/common');

const argv = process.argv.slice(2);
const cmd = argv[0] === 'pair' ? 'pair' : 'run';
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name) => argv.includes(name);
const cfgPath = path.resolve(opt('--config') || path.join(__dirname, 'config.json'));
const ORDER = ['contacts', 'receivables', 'payables', 'payments'];

async function http(server, method, url, token, body) {
  const r = await fetch(server.replace(/\/$/, '') + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

/* ---------------- pairing ---------------- */
async function pair() {
  const server = opt('--server'), code = opt('--code');
  if (!server || !code) { console.log('Usage: node connector.js pair --server https://your-server --code XXXX-XXXX [--name "Office PC"]'); process.exit(1); }
  const r = await http(server, 'POST', '/api/pair', null, { code, name: opt('--name') || 'Office PC' });
  let cfg = {};
  if (fs.existsSync(cfgPath)) cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  else cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.example.json'), 'utf8'));
  cfg.server = server; cfg.token = r.token;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  console.log('Paired. Saved to ' + cfgPath + '. Edit the "adapter" section, then run: node connector.js --test --once');
}

/* ---------------- sync ---------------- */
async function run() {
  if (!fs.existsSync(cfgPath)) { console.log('No config at ' + cfgPath + '. Run the pair command first.'); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const testMode = flag('--test') || !!cfg.testMode;
  const stateFile = path.join(path.dirname(cfgPath), 'connector-state.json');
  const st = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
  Object.assign(st, { cursor: st.cursor || 0, docs: st.docs || {}, snap: st.snap || {}, issues: st.issues || [] });
  ORDER.forEach((c) => { st.docs[c] = st.docs[c] || {}; st.snap[c] = st.snap[c] || {}; });
  const adapter = require('./adapters/' + cfg.adapter.type)(cfg.adapter);
  const owner = (coll) => (cfg.owners && cfg.owners[coll]) || 'both';
  const api = (m, u, b) => http(cfg.server, m, u, cfg.token, b);
  let me = null;
  const issue = (text) => { log('! ' + text); st.issues.unshift({ at: new Date().toISOString(), text }); st.issues = st.issues.slice(0, 50); };

  const idFor = (coll, ext) => (String(ext).startsWith('APP-') ? String(ext).slice(4) : 'x-' + ext);
  const docOf = (coll, id) => st.docs[coll][id];

  async function pull() {
    for (;;) {
      const out = await api('GET', '/api/state?since=' + st.cursor + '&limit=200');
      out.changes.forEach((c) => {
        if (!ORDER.includes(c.coll)) return;
        if (c.deleted) delete st.docs[c.coll][c.id]; else st.docs[c.coll][c.id] = { data: c.data, rev: c.rev, by: c.by };
      });
      st.cursor = out.seq;
      if (!out.more) break;
    }
  }

  /* desktop row -> app document (null when it points at something the server does not have yet) */
  function toDoc(coll, n) {
    const id = idFor(coll, n.extId), ex = (docOf(coll, id) || {}).data || {};
    const ext = ex.extId || (String(n.extId).startsWith('APP-') ? undefined : n.extId);
    if (coll === 'contacts') return Object.assign({ note: '' }, ex, { id, name: n.name, phone: n.phone, email: n.email, type: n.type, extId: ext });
    if (coll === 'payments') {
      const recId = idFor(n.kind, n.invoiceExtId), rec = docOf(n.kind, recId);
      if (!rec) return null;
      const d = Object.assign({ note: '', by: 'desktop', no: 'D-' + n.extId }, ex, { id, kind: n.kind, recordId: recId, contactId: rec.data.contactId, amount: n.amount, date: n.date, method: n.method, extId: ext });
      if (n.ref) d.ref = n.ref;
      return d;
    }
    const contactId = idFor('contacts', n.contactExtId);
    if (!docOf('contacts', contactId)) return null;
    return Object.assign({ note: '', assignee: 'admin' }, ex, { id, doc: n.doc, contactId, total: n.total, date: n.date, due: n.due, extId: ext });
  }
  /* app document -> row for the desktop */
  function toRow(coll, doc, ext) {
    if (coll === 'contacts') return { extId: ext, name: doc.name, phone: doc.phone || '', email: doc.email || '', type: doc.type || 'client' };
    if (coll === 'payments') {
      const rec = docOf(doc.kind, doc.recordId); if (!rec) return null;
      return { extId: ext, kind: doc.kind, invoiceExtId: rec.data.extId || 'APP-' + doc.recordId, amount: doc.amount, date: doc.date, method: doc.method || 'Cash', ref: doc.ref || '' };
    }
    const c = docOf('contacts', doc.contactId); if (!c) return null;
    return { extId: ext, doc: doc.doc, contactExtId: c.data.extId || 'APP-' + doc.contactId, contactName: c.data.name, total: doc.total, date: doc.date, due: doc.due };
  }

  async function pushDesktop(coll, raw) {
    const changes = [], hashes = [];
    for (const r of raw) {
      const n = normalize(coll, r), h = sig(coll, n);
      if (st.snap[coll][n.extId] === h) continue;
      if (coll === 'payments' && docOf(coll, idFor(coll, n.extId))) { st.snap[coll][n.extId] = h; continue; }
      const known = docOf(coll, idFor(coll, n.extId));
      if (known) { const same = toRow(coll, known.data, n.extId); if (same && sig(coll, normalize(coll, same)) === h) { st.snap[coll][n.extId] = h; continue; } }
      const doc = toDoc(coll, n);
      if (!doc) { log('Waiting: ' + coll + ' ' + n.extId + ' refers to a record the server does not have yet.'); continue; }
      changes.push({ coll, id: doc.id, baseRev: (docOf(coll, doc.id) || {}).rev || 0, data: doc }); hashes.push({ ext: n.extId, h });
    }
    if (!changes.length) return;
    if (testMode) { log('[test] would send ' + changes.length + ' ' + coll + ' record(s) to the server'); return; }
    for (let i = 0; i < changes.length; i += 100) {
      const part = changes.slice(i, i + 100), res = await api('POST', '/api/push', { changes: part });
      res.results.forEach((r, k) => {
        const c = part[k], h = hashes[i + k];
        st.snap[coll][h.ext] = h.h;
        if (r.status === 'ok') docSet(coll, c.id, r.data || c.data, r.rev);
        else if (r.status === 'conflict') { if (r.data) docSet(coll, c.id, r.data, r.rev, true); issue('Conflict on ' + coll + ' ' + h.ext + ': a phone changed it too. The admin decides in the app (Live Sync).'); }
        else { if (r.data) docSet(coll, c.id, r.data, r.rev, true); issue('Server refused ' + coll + ' ' + h.ext + ': ' + r.reason); }
      });
    }
    log('Sent ' + changes.length + ' ' + coll + ' record(s) to the server.');
  }
  function docSet(coll, id, data, rev, theirs) { st.docs[coll][id] = { data, rev, by: theirs ? null : me }; }

  function pendingRows(coll, raw) {
    const have = new Map(raw.map((r) => { const n = normalize(coll, r); return [n.extId, n]; }));
    const out = [];
    Object.entries(st.docs[coll]).forEach(([id, d]) => {
      const ext = d.data.extId || 'APP-' + id, row = toRow(coll, d.data, ext);
      if (!row) return;
      const there = have.get(ext);
      if (!there) { out.push(row); return; }
      if (coll !== 'payments' && d.by !== me && sig(coll, normalize(coll, row)) !== sig(coll, there)) out.push(row);
    });
    return out;
  }

  async function cycle() {
    if (!me) me = (await api('GET', '/api/me')).device.id;
    await pull();
    const raw = {};
    for (const coll of ORDER) { raw[coll] = await adapter.read(coll); if (owner(coll) !== 'app') await pushDesktop(coll, raw[coll]); }
    for (const coll of ORDER) {
      if (owner(coll) === 'desktop') continue;
      const rows = pendingRows(coll, raw[coll]);
      if (testMode) { log('[test] would write ' + rows.length + ' ' + coll + ' row(s) for the desktop'); continue; }
      if (adapter.name === 'csv' || rows.length) { await adapter.write(coll, rows); if (rows.length) log('Wrote ' + rows.length + ' ' + coll + ' row(s) for the desktop.'); }
    }
    if (!testMode) fs.writeFileSync(stateFile, JSON.stringify({ cursor: st.cursor, docs: st.docs, snap: st.snap, issues: st.issues }));
  }

  log('LedgerFlow connector started' + (testMode ? ' in TEST MODE (nothing is written)' : '') + '. Adapter: ' + adapter.name + '. Server: ' + cfg.server);
  const guarded = async () => { try { await cycle(); } catch (e) { log('Cycle failed: ' + e.message); if (flag('--once')) process.exitCode = 1; } };
  await guarded();
  if (flag('--once')) return;
  setInterval(guarded, Math.max(5, Number(cfg.intervalSec) || 30) * 1000);
}

(cmd === 'pair' ? pair() : run()).catch((e) => { console.error(e.message); process.exit(1); });
