/* Confirming a mobile number with an SMS code. node server/test/otp.test.js */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 20300 + Math.floor(Math.random() * 400);
const base = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-otp-'));
const smsFile = path.join(dir, 'sms.log');
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const call = async (method, url, token, body) => {
  const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const sent = () => (fs.existsSync(smsFile) ? fs.readFileSync(smsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const lastCode = (to) => { const m = sent().filter((x) => x.to === to).pop(); return m && (m.body.match(/\d{6}/) || [])[0]; };
let srv;

(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, SETUP_CODE: 'TEST-CODE', SERVE_APP: '0', LF_ENV_FILE: 'none', ACCOUNT_IP_LIMIT: '500', SMS_DRIVER: 'file', SMS_FILE: smsFile }), stdio: ['ignore', 'ignore', 'pipe'] });
  srv.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    let r = await call('GET', '/api/health'); ok(r.body.otp === true, 'the server says codes are on', r);
    const A = { company: 'Alpha Trading', name: 'Aisha', mobile: '0501111111', email: 'a@alpha.test', pin: '482913' };
    r = await call('POST', '/api/signup', null, A); ok(r.status === 400, 'a company cannot be created without a code', r);
    r = await call('POST', '/api/otp/send', null, { mobile: 'abc' }); ok(r.status === 400, 'a bad number gets no code', r);
    r = await call('POST', '/api/otp/send', null, { mobile: '0501111111' }); ok(r.status === 200 && r.body.sent, 'a code is sent', r);
    ok(sent().length === 1 && sent()[0].to === '966501111111', 'to the right number, in full international form', sent());
    ok(!JSON.stringify(r.body).match(/\d{6}/), 'and the code is not in the reply');
    r = await call('POST', '/api/otp/send', null, { mobile: '0501111111' }); ok(r.status === 429, 'asking again at once is refused', r);
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { otp: '000000' })); ok(r.status === 400, 'a wrong code is refused', r);
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { mobile: '0509999999', otp: lastCode('966501111111') })); ok(r.status === 400, 'a code only works for the number it was sent to', r);
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { otp: lastCode('966501111111') })); ok(r.status === 200, 'the right code creates the company', r);
    const a = r.body.token;
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { company: 'Second', otp: lastCode('966501111111') })); ok(r.status === 400, 'a code works only once', r);

    r = await call('POST', '/api/users', a, { name: 'Sami', mobile: '0503333333', email: 's@alpha.test', pin: '615243' }); ok(r.status === 400, 'a person cannot be added without a code', r);
    r = await call('POST', '/api/otp/send', a, { mobile: '0503333333' }); ok(r.status === 200, 'the admin asks for a code for the new person', r);
    r = await call('POST', '/api/users', a, { name: 'Sami', mobile: '0503333333', email: 's@alpha.test', pin: '615243', otp: '111111' }); ok(r.status === 400, 'a wrong code does not add the person', r);
    r = await call('POST', '/api/users', a, { name: 'Sami', mobile: '0503333333', email: 's@alpha.test', pin: '615243', otp: lastCode('966503333333') }); ok(r.status === 200, 'the right code adds the person', r);
    r = await call('GET', '/api/users', a); ok(r.body.users.length === 2, 'and they are in the team', r);

    await call('POST', '/api/otp/send', null, { mobile: '0504444444' });
    let last;
    for (let i = 0; i < 5; i++) last = await call('POST', '/api/signup', null, Object.assign({}, A, { company: 'Third', mobile: '0504444444', otp: '00000' + i }));
    r = await call('POST', '/api/signup', null, Object.assign({}, A, { company: 'Third', mobile: '0504444444', otp: lastCode('966504444444') })); ok(r.status === 400, 'five wrong guesses cancel the code, even the right one', r);
  } catch (e) { fail++; console.log('  FAIL crashed ->', e.message); }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
