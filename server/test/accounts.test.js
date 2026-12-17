/* Company accounts: sign-up, log-in, staff, and companies kept apart. node server/test/accounts.test.js */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 19800 + Math.floor(Math.random() * 400);
const base = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-acc-'));
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const call = async (method, url, token, body) => {
  const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
let srv;
const startServer = async () => { /* restarting clears the per-address limit; the per-mobile limit is kept in the database */
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, SETUP_CODE: 'TEST-CODE', PLANS: 'off', SERVE_APP: '0', LF_ENV_FILE: 'none', ACCOUNT_IP_LIMIT: '500' }) });
  srv.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/health'); return; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
};
const stopServer = () => new Promise((done) => { srv.on('exit', done); srv.kill(); });
const fake = !!process.env.MONGODB_DRIVER; /* the pretend MongoDB forgets everything on restart */
const fresh = async () => { if (!fake) { await stopServer(); await startServer(); } };
const state = async (t) => (await call('GET', '/api/state?since=0&limit=500', t)).body.changes || [];
const push = async (t, c) => (await call('POST', '/api/push', t, { changes: c })).body.results;
const change = (coll, data, extra) => Object.assign({ coll, id: data.id, baseRev: 0, data }, extra);

(async () => {
  await startServer();
  try {
    console.log('creating companies');
    const A = { company: 'Alpha Trading', name: 'Aisha', mobile: '0501111111', email: 'a@alpha.test', pin: '482913' };
    let r = await call('POST', '/api/signup', null, Object.assign({}, A, { pin: '1234' })); ok(r.status === 400, 'a 4-digit PIN is refused', r);
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { pin: '111111' })); ok(r.status === 400, 'an easy PIN is refused', r);
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { email: 'nope' })); ok(r.status === 400, 'a bad e-mail is refused', r);
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { mobile: '12' })); ok(r.status === 400, 'a bad mobile number is refused', r);
    r = await call('POST', '/api/signup', null, A); ok(r.status === 200 && r.body.role === 'admin' && r.body.user.mobile === '966501111111', 'sign-up makes a company and its admin', r);
    const a = r.body.token, aId = r.body.user.id, aOrg = r.body.company.id;
    ok(!JSON.stringify(r.body).includes('pinKey'), 'the PIN hash is never sent out');
    r = await call('POST', '/api/signup', null, { company: 'Beta Foods', name: 'Badr', mobile: '0502222222', email: 'b@beta.test', pin: '739154' }); ok(r.status === 200, 'a second company signs up', r);
    const b = r.body.token, bId = r.body.user.id;

    console.log('adding staff');
    r = await call('POST', '/api/users', a, { name: 'Sami', mobile: '0503333333', email: 's@alpha.test', pin: '482913' }); ok(r.status === 409 && /Aisha/.test(r.body.error), 'PINs are unique inside a company', r);
    r = await call('POST', '/api/users', a, { name: 'Sami', mobile: '0503333333', email: 's@alpha.test', pin: '615243', perm: { view_receivables: 1, nonsense: 1 } }); ok(r.status === 200 && r.body.user.role === 'member' && !r.body.user.perm.nonsense, 'the admin adds a staff member', r);
    const samiId = r.body.user.id;
    r = await call('POST', '/api/users', a, { name: 'Dup', mobile: '+966503333333', email: 'd@alpha.test', pin: '808182' }); ok(r.status === 409, 'the same mobile cannot be added twice to a company', r);
    r = await call('POST', '/api/users', b, { name: 'Bilal', mobile: '0504444444', email: 'x@beta.test', pin: '482913' }); ok(r.status === 200, 'another company may use the same PIN', r);

    console.log('logging in');
    r = await call('POST', '/api/login', null, { mobile: '+966 50 333 3333', pin: '615243' }); ok(r.status === 200 && r.body.role === 'device' && r.body.company.id === aOrg, 'staff log in with mobile and PIN into their company', r);
    const s = r.body.token;
    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '000000' }); ok(r.status === 401, 'a wrong PIN is refused', r);
    r = await call('POST', '/api/login', null, { mobile: '0509999999', pin: '615243' }); ok(r.status === 401, 'an unknown number gets the same answer', r);
    r = await call('POST', '/api/users', s, { name: 'Z', mobile: '0505555555', email: 'z@a.test', pin: '919293' }); ok(r.status === 403, 'staff cannot add people', r);
    r = await call('GET', '/api/users', s); ok(r.status === 403, 'staff cannot list accounts', r);

    console.log('companies are kept apart');
    await push(a, [change('contacts', { id: 'c1', name: 'Alpha client' }), change('receivables', { id: 'r1', doc: 'INV-0001', contactId: 'c1', total: 100 })]);
    let rows = await state(b);
    ok(!rows.some((x) => x.id === 'c1' || x.id === 'r1' || x.id === aId || x.id === samiId), 'company B sees none of company A', rows.map((x) => x.id));
    ok(rows.filter((x) => x.coll === 'settings')[0].data.company === 'Beta Foods', 'company B sees its own settings');
    let out = await push(b, [change('payments', { id: 'px', kind: 'receivables', recordId: 'r1', amount: 10 })]); ok(out[0].status === 'rejected', 'B cannot pay A\'s invoice', out);
    out = await push(b, [change('contacts', { id: 'c1', name: 'Beta client' })]); ok(out[0].status === 'ok', 'B may reuse the same record id', out);
    out = await push(b, [change('receivables', { id: 'r9', doc: 'INV-0001', contactId: 'c1', total: 50 })]); ok(out[0].status === 'ok' && !out[0].data, 'invoice numbers are counted per company', out);
    rows = await state(a); ok(rows.find((x) => x.id === 'c1').data.name === 'Alpha client', 'A\'s record was not overwritten');
    r = await call('GET', '/api/users', b); ok(r.body.users.length === 2 && !r.body.users.some((u) => u.id === aId), 'B lists only its own people', r.body);
    r = await call('POST', '/api/users/' + samiId, b, { blocked: true }); ok(r.status === 404, 'B cannot block A\'s staff', r);
    r = await call('POST', '/api/users/' + samiId, b, { pin: '246810' }); ok(r.status === 404, 'B cannot reset A\'s PINs', r);
    const aDevices = (await call('GET', '/api/devices', a)).body.devices;
    const bDevices = (await call('GET', '/api/devices', b)).body.devices;
    ok(aDevices.length === 2 && bDevices.length === 1, 'each admin sees only their own devices', [aDevices.length, bDevices.length]);
    await call('DELETE', '/api/devices/' + aDevices[0].id, b);
    r = await call('GET', '/api/me', a); ok(r.status === 200, 'B cannot remove A\'s phone', r);
    r = await call('GET', '/api/events', b); ok(!JSON.stringify(r.body).includes('Sami'), 'B\'s history shows nothing about A');
    r = await call('GET', '/api/conflicts', b); ok(r.body.conflicts.length === 0, 'B has no conflicts from A');
    out = await push(a, [change('team', { id: bId, name: 'hijack', role: 'admin' })]); ok(out[0].status === 'rejected', 'accounts cannot be changed through sync', out);

    console.log('office computer and old setup-code mode');
    r = await call('POST', '/api/codes', a, { kind: 'phone' }); ok(r.status === 400, 'company accounts add phones by log-in, not codes', r);
    r = await call('POST', '/api/codes', a, { kind: 'connector' }); const code = r.body.code;
    r = await call('POST', '/api/pair', null, { code }); const pc = r.body.token;
    rows = await state(pc); ok(rows.some((x) => x.id === 'r1') && !rows.some((x) => x.id === 'r9'), 'the office computer joins only its company');
    r = await call('POST', '/api/setup', null, { setupCode: 'TEST-CODE', name: 'old style' }); ok(r.status === 200, 'setup-code mode still works', r);
    const legacy = r.body.token;
    ok((await state(legacy)).length === 0, 'the setup-code company sees no account data');
    r = await call('GET', '/api/users', legacy); ok(r.status === 403, 'setup-code phones cannot manage accounts', r);

    await fresh();
    console.log('admin controls');
    r = await call('POST', '/api/users/' + aId, a, { blocked: true }); ok(r.status === 400, 'the admin cannot block themself', r);
    r = await call('POST', '/api/users/' + aId, a, { role: 'member' }); ok(r.status === 400, 'the last admin cannot be demoted', r);
    r = await call('POST', '/api/users/' + samiId, a, { role: 'admin' }); ok(r.status === 200, 'staff can be made admin', r);
    r = await call('GET', '/api/users', s); ok(r.status === 200, 'the new role works at once', r);
    r = await call('POST', '/api/users/' + samiId, a, { role: 'member', blocked: true }); ok(r.status === 200, 'the admin blocks staff', r);
    r = await call('GET', '/api/state', s); ok(r.status === 401, 'a blocked person\'s phone is shut out', r);
    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '615243' }); ok(r.status === 403, 'and cannot log in', r);
    await call('POST', '/api/users/' + samiId, a, { blocked: false });
    r = await call('POST', '/api/users/' + samiId, a, { pin: '374859' }); ok(r.status === 200, 'the admin resets a PIN', r);
    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '615243' }); ok(r.status === 401, 'the old PIN stops working', r);
    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '374859' }); ok(r.status === 200, 'the new PIN works', r);
    const s2 = r.body.token;
    r = await call('POST', '/api/me/pin', s2, { current: '000000', pin: '590817' }); ok(r.status === 400, 'changing your PIN needs the current one', r);
    r = await call('POST', '/api/me/pin', s2, { current: '374859', pin: '482913' }); ok(r.status === 409 && r.body.error === 'Choose a different PIN.', 'staff are not told whose PIN it is', r);
    r = await call('POST', '/api/me/pin', s2, { current: '374859', pin: '590817' }); ok(r.status === 200, 'staff change their own PIN', r);
    r = await call('POST', '/api/logout', s2); r = await call('GET', '/api/state', s2); ok(r.status === 401, 'logging out ends the session', r);

    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '590817' }); const s3 = r.body.token;
    r = await call('DELETE', '/api/users/' + aId, a); ok(r.status === 400, 'the admin cannot remove themself', r);
    r = await call('DELETE', '/api/users/' + bId, a); ok(r.status === 404, 'an admin cannot remove people of another company', r);
    r = await call('DELETE', '/api/users/' + samiId, s3); ok(r.status === 403, 'staff cannot remove anyone', r);
    const exp = { id: 'exp-sami-1', amount: 75, category: 'Fuel', date: '2026-12-01', note: 'van', by: samiId, status: 'approved' };
    r = await push(s3, [change('expenses', exp)]); ok(r && r[0].status === 'ok', 'staff save an expense on the server', r);
    r = await call('GET', '/api/export', s3); ok(r.status === 403, 'staff cannot download the company export', r);
    r = await call('DELETE', '/api/users/' + samiId, a); ok(r.status === 200, 'the admin removes a person', r);
    r = await state(a); ok(r.some((c) => c.coll === 'expenses' && c.id === 'exp-sami-1' && !c.deleted), 'their expense stays in the admin\'s records', r.length);
    ok(r.some((c) => c.coll === 'settings' && c.data && c.data.former && c.data.former[samiId]), 'their name is remembered for those entries', r.filter((c) => c.coll === 'settings'));
    r = await call('GET', '/api/export', a); ok(r.status === 200 && r.body.docs.some((d) => d.coll === 'expenses' && d.id === 'exp-sami-1') && r.body.docs.some((d) => d.coll === 'team' && d.id === samiId && d.deleted), 'the admin export holds every record, also of the removed person', r.body.docs && r.body.docs.length);
    ok(!JSON.stringify(r.body).includes('pinKey'), 'the export holds no PIN data');
    r = await call('GET', '/api/export', b); ok(r.status === 200 && !r.body.docs.some((d) => d.id === 'exp-sami-1'), 'another company\'s export never holds these records', r.status);
    r = await call('GET', '/api/state', s3); ok(r.status === 401, 'a removed person\'s phone is shut out', r);
    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '590817' }); ok(r.status === 401, 'and cannot log in again', r);
    r = await call('GET', '/api/users', a); ok(!r.body.users.some((u) => u.id === samiId), 'they are gone from the team list', r);
    r = await call('GET', '/api/users', b); ok(r.status === 200 && r.body.users.length >= 1, 'the other company is untouched', r);
    await fresh();
    console.log('one number in two companies, and guessing');
    r = await call('POST', '/api/users', b, { name: 'Aisha B', mobile: '0501111111', email: 'a@alpha.test', pin: '482914' }); ok(r.status === 200, 'a number can work for two companies', r);
    await call('POST', '/api/users/' + r.body.user.id, b, { pin: '560719' });
    r = await call('POST', '/api/signup', null, { company: 'Alpha Two', name: 'Aisha', mobile: '0501111111', email: 'a@alpha.test', pin: '482913' });
    r = await call('POST', '/api/login', null, { mobile: '0501111111', pin: '482913' }); ok(r.status === 200 && r.body.choose && r.body.choose.length === 2 && !r.body.token, 'with two matches the person chooses the company', r);
    r = await call('POST', '/api/login', null, { mobile: '0501111111', pin: '482913', orgId: aOrg }); ok(r.status === 200 && r.body.company.id === aOrg, 'and gets into the chosen one', r);
    await fresh();
    const seen = [];
    for (let i = 0; i < 6; i++) seen.push((await call('POST', '/api/login', null, { mobile: '0502222222', pin: '10000' + i })).status);
    ok(seen.slice(0, 5).every((x) => x === 401) && seen[5] === 429, 'five wrong PINs lock the number', seen);
    await fresh();
    r = await call('POST', '/api/login', null, { mobile: '0502222222', pin: '739154' }); ok(r.status === 429, 'even the right PIN waits, also after a restart', r);
  } catch (e) { fail++; console.log('  FAIL test crashed: ' + (e && e.stack || e)); }
  await stopServer();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp */ }
  process.exit(fail ? 1 : 0);
})();
