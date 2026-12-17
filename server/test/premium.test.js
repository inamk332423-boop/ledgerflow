/* Free and Premium plans: employee limit, upgrade message, owner switching, nothing locked on expiry. node server/test/premium.test.js */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const PORT = 20300 + Math.floor(Math.random() * 400), base = 'http://127.0.0.1:' + PORT, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-prem-'));
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const call = async (method, url, token, body, hdr) => { const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, hdr || {}), body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
let srv;
(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: dir, SETUP_CODE: 'TEST-CODE', SERVE_APP: '0', LF_ENV_FILE: 'none', PLANS: 'on', OWNER_KEY: 'owner-secret-1', UPGRADE_CONTACT: '+966500000000 (WhatsApp)', ACCOUNT_IP_LIMIT: '1000', FREE_EMPLOYEES: '' }), stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    let r = await call('POST', '/api/signup', null, { company: 'Free Co', name: 'Fay', mobile: '0501111111', email: 'f@f.test', pin: '482913' });
    ok(r.status === 200 && r.body.plan.tier === 'free' && r.body.plan.employees === 1, 'a new company starts on the free plan with 1 employee', r.body.plan);
    const t = r.body.token, org = r.body.company.id;
    r = await call('POST', '/api/users', t, { name: 'Emp One', mobile: '0502222222', email: 'e1@f.test', pin: '615243' }); ok(r.status === 200, 'the first employee is allowed', r);
    r = await call('POST', '/api/users', t, { name: 'Emp Two', mobile: '0503333333', email: 'e2@f.test', pin: '718293' });
    ok(r.status === 402 && /Premium/.test(r.body.error) && /966500000000/.test(r.body.error), 'a second employee needs Premium, and the message says whom to ask', r);
    r = await call('POST', '/api/users', t, { name: 'Boss 2', mobile: '0504444444', email: 'b2@f.test', pin: '818293', role: 'admin' }); ok(r.status === 402, 'a second admin needs Premium too', r);
    r = await call('POST', '/api/codes', t, { kind: 'connector' }); ok(r.status === 402 && /Premium/.test(r.body.error), 'the office-computer connection needs Premium', r);
    r = await call('GET', '/api/plan', t); ok(r.status === 200 && r.body.plan.tier === 'free' && r.body.employees === 1 && r.body.plan.contact, 'the app can read the plan and how many employees are used', r.body);

    console.log('owner');
    r = await call('GET', '/api/owner/companies', null, null); ok(r.status === 401, 'the owner list needs the key', r);
    r = await call('GET', '/api/owner/companies', null, null, { 'X-Owner-Key': 'wrong' }); ok(r.status === 401, 'a wrong key is refused', r);
    r = await call('GET', '/api/owner/companies', null, null, { 'X-Owner-Key': 'owner-secret-1' }); ok(r.status === 200 && r.body.companies.length === 1 && r.body.companies[0].plan.tier === 'free' && r.body.companies[0].people === 2, 'the owner sees every company and its plan', r.body);
    r = await call('POST', '/api/owner/plan', null, { company: org, tier: 'premium', until: 'soon' }, { 'X-Owner-Key': 'owner-secret-1' }); ok(r.status === 400, 'Premium needs a proper end date', r);
    r = await call('POST', '/api/owner/plan', t, { company: org, tier: 'premium', until: '2099-01-01' }); ok(r.status === 401, 'a customer cannot upgrade itself', r);
    r = await call('POST', '/api/owner/plan', null, { company: org, tier: 'premium', until: '2099-01-01' }, { 'X-Owner-Key': 'owner-secret-1' }); ok(r.status === 200 && r.body.plan.tier === 'premium', 'the owner switches a company to Premium', r);
    r = await call('POST', '/api/users', t, { name: 'Emp Two', mobile: '0503333333', email: 'e2@f.test', pin: '718293' }); ok(r.status === 200, 'Premium allows more employees', r);
    r = await call('POST', '/api/codes', t, { kind: 'connector' }); ok(r.status === 200 && r.body.code, 'and the office-computer connection', r);

    console.log('expiry never locks data');
    r = await call('POST', '/api/owner/plan', null, { company: org, tier: 'premium', until: '2000-01-01' }, { 'X-Owner-Key': 'owner-secret-1' }); ok(r.status === 200 && r.body.plan.tier === 'free' && r.body.plan.expired, 'a past end date counts as free', r.body);
    r = await call('POST', '/api/login', null, { mobile: '0503333333', pin: '718293' }); ok(r.status === 200 && r.body.token, 'the extra employee can still log in after Premium ended', r);
    r = await call('GET', '/api/export', t); ok(r.status === 200, 'the admin can still export everything', r.status);
    r = await call('POST', '/api/users', t, { name: 'Emp Three', mobile: '0505555555', email: 'e3@f.test', pin: '919293' }); ok(r.status === 402, 'but no new employee can be added', r);
  } catch (e) { fail++; console.log('  FAIL crashed: ' + (e && e.stack || e)); }
  srv.kill(); console.log('\n' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp */ }
  process.exit(fail ? 1 : 0);
})();
