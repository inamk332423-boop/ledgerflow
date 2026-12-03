/* Many devices pay the same invoice at the same instant: the balance must never be exceeded. node server/test/race.test.js */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 19300 + Math.floor(Math.random() * 400);
const base = 'http://127.0.0.1:' + PORT;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-race-'));
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const call = async (method, url, token, body) => {
  const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: path.join(tmp, 'd'), SETUP_CODE: 'RACE-CODE', SERVE_APP: '0', LF_ENV_FILE: 'none' }) });
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    const admin = (await call('POST', '/api/setup', null, { setupCode: 'RACE-CODE', name: 'Owner' })).body.token;
    const push = (c) => call('POST', '/api/push', admin, { changes: c });
    await push([{ coll: 'contacts', id: 'c1', baseRev: 0, data: { id: 'c1', name: 'Client', type: 'client' } }]);
    await push([{ coll: 'receivables', id: 'r1', baseRev: 0, data: { id: 'r1', doc: 'INV-0001', contactId: 'c1', total: 100, date: '2026-12-02', due: '2026-12-09' } }]);

    console.log('20 phones each pay 30 on an invoice of 100 at the same moment');
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => push([{ coll: 'payments', id: 'p' + i, baseRev: 0, data: { id: 'p' + i, kind: 'receivables', recordId: 'r1', contactId: 'c1', amount: 30, date: '2026-12-02', method: 'Cash', no: 'RCPT-00001' } }])));
    const statuses = results.map((r) => r.body.results && r.body.results[0] && r.body.results[0].status);
    const accepted = statuses.filter((s) => s === 'ok').length, refused = statuses.filter((s) => s === 'rejected').length;
    ok(results.every((r) => r.status === 200), 'every request got an answer (no server errors)', results.map((r) => r.status));
    ok(accepted === 3, 'exactly 3 payments of 30 fit into 100', { accepted, refused });
    ok(accepted + refused === 20, 'the other 17 were refused, none lost', { accepted, refused });

    const state = (await call('GET', '/api/state?since=0&limit=500', admin)).body.changes.filter((c) => c.coll === 'payments');
    const paid = state.reduce((a, c) => a + c.data.amount, 0);
    ok(paid <= 100 && paid === 90, 'total paid on the server is 90, never above 100', paid);
    const nos = state.map((c) => c.data.no);
    ok(new Set(nos).size === nos.length, 'the three receipt numbers are all different', nos);
  } catch (e) { fail++; console.log('  FAIL test crashed: ' + (e && e.stack || e)); }
  await new Promise((done) => { srv.on('exit', done); srv.kill(); });
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temp */ }
  process.exit(fail ? 1 : 0);
})();
