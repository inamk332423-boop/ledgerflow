/* End-to-end test of the sync server: node server/test/server.test.js */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 18900 + Math.floor(Math.random() * 500);
const base = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-test-'));
let failed = 0, passed = 0;
const ok = (cond, name, extra) => { if (cond) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : '')); } };
const call = async (method, url, token, body) => {
  const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, SETUP_CODE: 'TEST-CODE', SERVE_APP: '0', LF_ENV_FILE: 'none' }) });
  let out = ''; srv.stdout.on('data', (d) => { out += d; }); srv.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    console.log('setup and pairing');
    let r = await call('GET', '/api/health'); ok(r.body.needsSetup === true, 'fresh server needs setup');
    r = await call('POST', '/api/setup', null, { setupCode: 'WRONG', name: 'x' }); ok(r.status === 401, 'wrong setup code refused');
    r = await call('POST', '/api/setup', null, { setupCode: 'test-code', name: 'Owner phone' }); ok(r.status === 200 && r.body.role === 'admin', 'setup code makes the first admin device', r);
    const admin = r.body.token;
    r = await call('POST', '/api/setup', null, { setupCode: 'TEST-CODE', name: 'again' }); ok(r.status === 403, 'setup cannot be used twice');
    r = await call('GET', '/api/state'); ok(r.status === 401, 'no token means no data');
    r = await call('POST', '/api/codes', admin, { kind: 'phone' }); ok(!!r.body.code, 'admin makes a pairing code');
    const staffCode = r.body.code;
    r = await call('POST', '/api/pair', null, { code: staffCode, name: 'Ahmed phone' }); ok(r.status === 200 && r.body.role === 'device', 'staff phone pairs with the code');
    const staff = r.body.token, staffId = r.body.deviceId;
    r = await call('POST', '/api/pair', null, { code: staffCode, name: 'again' }); ok(r.status === 401, 'a pairing code works once');
    r = await call('POST', '/api/codes', staff, { kind: 'phone' }); ok(r.status === 403, 'staff phone cannot make codes');
    r = await call('POST', '/api/codes', admin, { kind: 'connector' });
    r = await call('POST', '/api/pair', null, { code: r.body.code, name: 'Office PC' }); ok(r.body.role === 'connector', 'connector pairs');
    const conn = r.body.token;

    console.log('documents, numbering and conflicts');
    const contact = { id: 'c1', name: 'Acme', phone: '+966', type: 'client' };
    r = await call('POST', '/api/push', admin, { changes: [{ coll: 'contacts', id: 'c1', baseRev: 0, data: contact }] }); ok(r.body.results[0].status === 'ok' && r.body.results[0].rev === 1, 'new contact saved as rev 1', r.body);
    const inv = (id, doc) => ({ coll: 'receivables', id, baseRev: 0, data: { id, doc, contactId: 'c1', total: 1000, date: '2026-12-02', due: '2026-12-02', assignee: 'admin' } });
    r = await call('POST', '/api/push', admin, { changes: [inv('r1', 'INV-0001')] }); ok(r.body.results[0].status === 'ok', 'receivable saved');
    r = await call('POST', '/api/push', staff, { changes: [inv('r2', 'INV-0001')] }); ok(r.body.results[0].status === 'ok' && r.body.results[0].data && r.body.results[0].data.doc === 'INV-0002', 'duplicate invoice number is renumbered', r.body.results[0]);
    r = await call('POST', '/api/push', staff, { changes: [{ coll: 'receivables', id: 'r3', baseRev: 0, data: { id: 'r3', doc: 'INV-0003', contactId: 'c1', total: 0 } }] }); ok(r.body.results[0].status === 'rejected', 'zero total refused');
    r = await call('POST', '/api/push', staff, { changes: [{ coll: 'team', id: 'u1', baseRev: 0, data: { id: 'u1', name: 'Hack', role: 'admin' } }] }); ok(r.body.results[0].status === 'rejected', 'staff device cannot change team');
    r = await call('POST', '/api/push', admin, { changes: [{ coll: 'team', id: 'u1', baseRev: 0, data: { id: 'u1', name: 'Ahmed', role: 'member' } }, { coll: 'settings', id: 'main', baseRev: 0, data: { id: 'main', company: 'Al Noor' } }] }); ok(r.body.results.every((x) => x.status === 'ok'), 'admin device can change team and settings');

    const edit = (by, phone, base) => call('POST', '/api/push', by, { changes: [{ coll: 'contacts', id: 'c1', baseRev: base, data: Object.assign({}, contact, { phone }) }] });
    r = await edit(admin, '+966111', 1); ok(r.body.results[0].status === 'ok' && r.body.results[0].rev === 2, 'edit with the right base revision is accepted');
    r = await edit(staff, '+966222', 1); ok(r.body.results[0].status === 'conflict' && r.body.results[0].data.phone === '+966111', 'edit on an old revision is a conflict and the server copy is returned', r.body.results[0]);
    r = await call('GET', '/api/conflicts', admin); ok(r.body.conflicts.length === 1 && r.body.conflicts[0].mine.phone === '+966222', 'conflict is kept for the admin');
    r = await call('GET', '/api/conflicts', staff); ok(r.status === 403, 'staff cannot read conflicts');
    const cid = (await call('GET', '/api/conflicts', admin)).body.conflicts[0].id;
    r = await call('POST', '/api/conflicts/' + cid, admin, { keep: 'mine' }); ok(r.status === 200, 'admin keeps the changed copy');
    r = await call('GET', '/api/state?since=0', admin); const c1 = r.body.changes.find((x) => x.coll === 'contacts' && x.id === 'c1'); ok(c1.data.phone === '+966222' && c1.rev === 3, 'resolved conflict becomes revision 3', c1);

    console.log('payments');
    const pay = (id, amount, recordId, no) => ({ coll: 'payments', id, baseRev: 0, data: { id, kind: 'receivables', recordId, contactId: 'c1', amount, date: '2026-12-02', method: 'Cash', no: no || 'RCPT-00001' } });
    r = await call('POST', '/api/push', staff, { changes: [pay('p1', 400, 'r1')] }); ok(r.body.results[0].status === 'ok', 'partial payment accepted');
    r = await call('POST', '/api/push', staff, { changes: [pay('p2', 700, 'r1', 'RCPT-00002')] }); ok(r.body.results[0].status === 'rejected' && /pending balance/.test(r.body.results[0].reason), 'payment above the balance refused', r.body.results[0]);
    r = await call('POST', '/api/push', staff, { changes: [pay('p3', 600, 'r1', 'RCPT-00001')] }); ok(r.body.results[0].status === 'ok' && r.body.results[0].data && r.body.results[0].data.no === 'RCPT-00002', 'full balance accepted and duplicate receipt number renumbered', r.body.results[0]);
    r = await call('POST', '/api/push', staff, { changes: [pay('p4', 1, 'r1', 'RCPT-00009')] }); ok(r.body.results[0].status === 'rejected', 'nothing more can be paid once settled');
    r = await call('POST', '/api/push', staff, { changes: [pay('p5', 5, 'missing')] }); ok(r.body.results[0].status === 'rejected', 'payment for an unknown invoice refused');
    r = await call('POST', '/api/push', staff, { changes: [Object.assign(pay('p1', 399, 'r1'), {})] }); ok(r.body.results[0].status === 'rejected', 'saved payments cannot be changed');
    r = await call('POST', '/api/push', admin, { changes: [{ coll: 'receivables', id: 'r1', baseRev: 1, data: { id: 'r1', doc: 'INV-0001', contactId: 'c1', total: 500, date: '2026-12-02', due: '2026-12-02' } }] }); ok(r.body.results[0].status === 'rejected', 'invoice total cannot drop below payments already taken', r.body.results[0]);

    console.log('pulling changes');
    r = await call('GET', '/api/state?since=0&limit=3', staff); ok(r.body.more === true && r.body.changes.length === 3, 'state comes in pages');
    let since = 0, all = []; for (let i = 0; i < 30; i++) { const s = await call('GET', '/api/state?since=' + since + '&limit=3', staff); all = all.concat(s.body.changes); since = s.body.seq; if (!s.body.more) break; }
    ok(new Set(all.map((x) => x.coll + ':' + x.id)).size === 7, 'paging reaches every document (7 stored)', all.length);
    r = await call('GET', '/api/state?since=' + since, staff); ok(r.body.changes.length === 0, 'nothing new after the last page');

    console.log('devices');
    r = await call('GET', '/api/devices', admin); ok(r.body.devices.length === 3, 'admin lists devices');
    r = await call('DELETE', '/api/devices/' + staffId, admin); ok(r.status === 200, 'admin revokes a device');
    r = await call('GET', '/api/state', staff); ok(r.status === 401, 'a revoked device is locked out');
    r = await call('GET', '/api/state', conn); ok(r.status === 200, 'connector token works');
  } catch (e) { failed++; console.log('  FAIL test crashed: ' + (e && e.stack || e)); }
  await new Promise((done) => { srv.on("exit", done); srv.kill(); });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) console.log(out);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp folder is cleaned by the OS later */ }
  process.exit(failed ? 1 : 0);
})();
