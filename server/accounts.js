/*
  Company accounts: anyone can create a company and becomes its admin; only an admin adds people.
  People log in with mobile number + 6-digit PIN. Every company's data is kept apart by the "org" id,
  which always comes from the signed-in device on the server, never from what a phone sends.
  When an SMS service is set up (see sms.js), a mobile number must be confirmed with a 6-digit code before a company or a person is created.
  E-mail addresses are not verified.
*/
'use strict';
const crypto = require('node:crypto');

const PERMS = ['view_dashboard', 'view_receivables', 'view_payables', 'view_expenses', 'view_contacts', 'view_reports', 'create_records', 'add_contacts', 'record_payments', 'approve_expenses', 'export', 'view_all'];
const WINDOW = 15 * 60 * 1000, MAX_ATTEMPTS = 10, MAX_FAILS = 5, MAX_COMPANIES_PER_MOBILE = 5;

const bad = (message, code = 400) => Object.assign(new Error(message), { code });
const text = (v, label, max = 80) => { const s = String(v || '').trim(); if (!s) throw bad(label + ' is required.'); return s.slice(0, max); };

/* 0501234567, 501234567, +966501234567 and 00966501234567 are all the same number */
function mobileOf(v) {
  const raw = String(v || '').trim();
  let d = raw.replace(/\D/g, '');
  if (!raw.startsWith('+')) {
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '966' + d.slice(1);
    else if (d.length === 9 && d.startsWith('5')) d = '966' + d;
  }
  if (d.length < 8 || d.length > 15) throw bad('That mobile number does not look right. Write it like 0501234567 or +966501234567.');
  return d;
}
function emailOf(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) || s.length > 120) throw bad('Enter a valid e-mail address.');
  return s;
}
function pinOf(v) {
  const s = String(v || '');
  if (!/^\d{6}$/.test(s)) throw bad('The PIN must be 6 digits.');
  if (/^(\d)\1{5}$/.test(s) || s === '123456' || s === '654321') throw bad('That PIN is too easy to guess. Choose another.');
  return s;
}
const pinKey = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
const equal = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const permOf = (p) => { const o = {}; PERMS.forEach((k) => { if (p && p[k]) o[k] = 1; }); return o; };
const publicUser = (u) => ({ id: u.id, name: u.name, mobile: u.mobile, email: u.email, role: u.role, perm: u.perm, blocked: u.blocked });
const teamDoc = (u) => Object.assign(publicUser(u), { account: true });

/* ---------- plans: free (one admin + a limited number of employees) or premium until a date ---------- */
const FREE_EMPLOYEES = () => Math.max(0, Number(process.env.FREE_EMPLOYEES == null || process.env.FREE_EMPLOYEES === '' ? 1 : process.env.FREE_EMPLOYEES));
const today = () => new Date().toISOString().slice(0, 10);
function planOf(org) {
  const p = (org && org.plan) || {};
  const enabled = process.env.PLANS === 'on'; /* plans are switched off until the app is in the app stores: everyone gets everything */
  const premium = !enabled || p.tier === 'premium' && (!p.until || String(p.until) >= today());
  return { enabled, tier: premium ? 'premium' : 'free', until: p.until || '', expired: p.tier === 'premium' && !premium, employees: premium ? null : FREE_EMPLOYEES(), contact: process.env.UPGRADE_CONTACT || '' };
}
const upgrade = (what) => bad(what + ' This is a Premium feature. Ask ' + (process.env.UPGRADE_CONTACT || 'the LedgerFlow owner') + ' to upgrade your company.', 402);

module.exports = function accounts({ store, send, readBody, limited, sha, rid, sms }) {
  sms = sms || { enabled: false };
  async function startDevice(tx, u, company, name) {
    const token = rid(24), id = rid(8), role = u.role === 'admin' ? 'admin' : 'device';
    await tx.insertDevice({ org: u.org, userId: u.id, id, name: String(name || u.name).slice(0, 60), kind: 'app', role, tokenHash: sha(token) });
    await tx.org(u.org).logEvent(id, u.name + ' logged in');
    const o = await tx.getOrg(u.org);
    return { token, deviceId: id, role, kind: 'app', user: publicUser(u), company: { id: u.org, name: company }, plan: planOf(o) };
  }

  /* slow down PIN guessing: counted per mobile number, in the database, so restarting the server does not reset it */
  const emptyCount = () => ({ at: [], fails: 0, until: 0 });
  async function allowAttempt(key) {
    const wait = await store.transaction(async (tx) => {
      const t = Date.now(), s = (await tx.getThrottle(key)) || emptyCount();
      s.at = s.at.filter((x) => t - x < WINDOW);
      if (s.until > t) return s.until - t;
      if (s.at.length >= MAX_ATTEMPTS) return WINDOW - (t - s.at[0]);
      s.at.push(t); await tx.setThrottle(key, s); return 0;
    });
    if (wait) throw bad('Too many tries. Wait ' + Math.ceil(wait / 60000) + ' minutes.', 429);
  }
  async function noteResult(key, good) {
    await store.transaction(async (tx) => {
      const s = (await tx.getThrottle(key)) || emptyCount();
      if (good) s.fails = 0; else if (++s.fails >= MAX_FAILS) { s.fails = 0; s.until = Date.now() + WINDOW; }
      await tx.setThrottle(key, s);
    });
  }


  /* ---- confirming a mobile number with a code sent by SMS (only when an SMS service is set up) ---- */
  const OTP_TTL = 10 * 60 * 1000, OTP_TRIES = 5, OTP_SENDS_PER_HOUR = 3, OTP_DAILY_CAP = Number(process.env.OTP_DAILY_CAP) || 300;
  const codeHash = (code, salt) => crypto.scryptSync(String(code), salt, 32).toString('hex');
  async function otpSend(req, res, ip) {
    const b = await readBody(req), mobile = mobileOf(b.mobile);
    if (!sms.enabled) return send(res, 200, { ok: true, required: false });
    if (limited('otp:' + ip, 10)) throw bad('Too many tries. Wait a minute.', 429);
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'), salt = rid(8);
    await store.transaction(async (tx) => {
      const t = Date.now(), day = 'otpday:' + new Date(t).toISOString().slice(0, 10), key = 'otpsend:' + mobile;
      const d = (await tx.getThrottle(day)) || { n: 0 };
      if (d.n >= OTP_DAILY_CAP) throw bad('Codes cannot be sent right now. Try again tomorrow.', 429);
      const s = (await tx.getThrottle(key)) || emptyCount();
      s.at = s.at.filter((x) => t - x < 60 * 60 * 1000);
      if (s.at.length >= OTP_SENDS_PER_HOUR) throw bad('A code was already sent to this number. Wait a while before asking again.', 429);
      if (s.at.length && t - s.at[s.at.length - 1] < 30 * 1000) throw bad('Wait 30 seconds before asking for another code.', 429);
      s.at.push(t); d.n++;
      await tx.setThrottle(day, d); await tx.setThrottle(key, s);
      await tx.setThrottle('otp:' + mobile, { salt, h: codeHash(code, salt), exp: t + OTP_TTL, tries: 0 });
    });
    try { await sms.send(mobile, 'LedgerFlow code: ' + code + '. It is valid for 10 minutes. Do not share it with anyone who did not ask you to join.'); }
    catch (e) { console.error('SMS failed:', e.message); throw bad('The code could not be sent. Check the number and try again.', 502); }
    return send(res, 200, { ok: true, required: true, sent: true });
  }
  async function otpCheck(mobile, code) { /* throws unless the code is right; a wrong guess counts, 5 wrong guesses cancel the code */
    if (!sms.enabled) return;
    const c = String(code || '').trim();
    if (!/^\d{6}$/.test(c)) throw bad('Enter the 6-digit code that was sent by SMS to this mobile number.');
    const verdict = await store.transaction(async (tx) => {
      const k = 'otp:' + mobile, o = await tx.getThrottle(k);
      if (!o || o.exp < Date.now() || o.tries >= OTP_TRIES) return 'old';
      if (equal(codeHash(c, o.salt), o.h)) return 'ok';
      o.tries++; await tx.setThrottle(k, o); return 'wrong';
    });
    if (verdict === 'old') throw bad('That code has expired. Ask for a new code.');
    if (verdict === 'wrong') throw bad('That code is wrong.');
  }
  async function otpDone(mobile) { if (sms.enabled) await store.transaction(async (tx) => { await tx.setThrottle('otp:' + mobile, { salt: '', h: '', exp: 0, tries: OTP_TRIES }); }); }

  async function signup(req, res) {
    const b = await readBody(req);
    const company = text(b.company, 'Company name'), name = text(b.name, 'Your name');
    const mobile = mobileOf(b.mobile), email = emailOf(b.email), pin = pinOf(b.pin);
    await otpCheck(mobile, b.otp);
    const org = { id: 'co_' + rid(8), name: company, pinSalt: rid(16) };
    const u = { id: 'u_' + rid(8), org: org.id, name, mobile, email, role: 'admin', perm: {}, blocked: false, pinKey: pinKey(pin, org.pinSalt) };
    const out = await store.transaction(async (tx) => {
      if ((await tx.usersByMobile(mobile)).filter((x) => x.role === 'admin').length >= MAX_COMPANIES_PER_MOBILE) throw bad('This mobile number already manages several companies. Log in instead.', 403);
      await tx.insertOrg(org); await tx.insertUser(u);
      const co = tx.org(org.id);
      await co.putDoc('team', u.id, teamDoc(u), 'server', false);
      await co.putDoc('settings', 'main', { id: 'main', company, currency: 'SAR', invoicePrefix: 'INV-', billPrefix: 'BILL-', assignNew: 'creator' }, 'server', false);
      return startDevice(tx, u, company, b.deviceName);
    });
    await otpDone(mobile);
    return send(res, 200, out);
  }

  async function login(req, res) {
    const b = await readBody(req);
    const mobile = mobileOf(b.mobile), pin = String(b.pin || ''), key = 'login:' + mobile;
    await allowAttempt(key);
    const found = [];
    for (const u of await store.usersByMobile(mobile)) {
      const o = await store.getOrg(u.org);
      if (o && /^\d{6}$/.test(pin) && equal(pinKey(pin, o.pinSalt), u.pinKey)) found.push({ u, o });
    }
    await noteResult(key, found.length > 0);
    if (!found.length) return send(res, 401, { error: 'Wrong mobile number or PIN.' });
    let open = found.filter((f) => !f.u.blocked);
    if (!open.length) return send(res, 403, { error: 'This account is blocked. Ask your admin.' });
    if (b.orgId) open = open.filter((f) => f.o.id === b.orgId);
    if (!open.length) return send(res, 401, { error: 'Wrong mobile number or PIN.' });
    for (const f of open) { const d = await store.org(f.o.id).getDoc('settings', 'main'); f.company = (d && d.data.company) || f.o.name; } /* the admin may have renamed it */
    if (open.length > 1) return send(res, 200, { choose: open.map((f) => ({ orgId: f.o.id, company: f.company })) });
    return send(res, 200, await store.transaction((tx) => startDevice(tx, open[0].u, open[0].company, b.deviceName)));
  }

  /* each person in a company has their own PIN; only the admin is told who is using it */
  async function checkPinFree(tx, orgId, key, exceptId, tellWho) {
    const other = (await tx.org(orgId).listUsers()).find((x) => x.id !== exceptId && x.pinKey === key);
    if (other) throw bad(tellWho ? 'That PIN is already used by ' + other.name + '. Every person needs a different PIN.' : 'Choose a different PIN.', 409);
  }

  async function addUser(req, res, dev) {
    const b = await readBody(req);
    const name = text(b.name, 'Name'), mobile = mobileOf(b.mobile), email = emailOf(b.email), pin = pinOf(b.pin);
    await otpCheck(mobile, b.otp);
    const o = await store.getOrg(dev.org), key = pinKey(pin, o.pinSalt);
    const role = b.role === 'admin' ? 'admin' : 'member';
    const u = { id: 'u_' + rid(8), org: dev.org, name, mobile, email, role, perm: role === 'admin' ? {} : permOf(b.perm), blocked: false, pinKey: key };
    await store.transaction(async (tx) => {
      const co = tx.org(dev.org), same = (await co.listUsers()).find((x) => x.mobile === mobile);
      if (same) throw bad('That mobile number is already in your team (' + same.name + ').', 409);
      await checkPinFree(tx, dev.org, key, null, true);
      const plan = planOf(await tx.getOrg(dev.org));
      if (plan.tier === 'free') {
        const all = await co.listUsers();
        if (role === 'admin' && all.some((x) => x.role === 'admin')) throw upgrade('The free plan has one admin.');
        if (role === 'member' && all.filter((x) => x.role !== 'admin').length >= plan.employees) throw upgrade('The free plan includes ' + plan.employees + ' employee' + (plan.employees === 1 ? '' : 's') + '.');
      }
      await tx.insertUser(u);
      await co.putDoc('team', u.id, teamDoc(u), dev.id, false);
      await co.logEvent(dev.id, 'Added ' + name);
    });
    await otpDone(mobile);
    return send(res, 200, { user: publicUser(u) });
  }

  async function changeUser(req, res, dev, id) {
    const b = await readBody(req);
    const o = await store.getOrg(dev.org);
    const key = b.pin !== undefined ? pinKey(pinOf(b.pin), o.pinSalt) : null;
    const out = await store.transaction(async (tx) => {
      const co = tx.org(dev.org), all = await co.listUsers(), u = all.find((x) => x.id === id);
      if (!u) throw bad('Person not found.', 404); /* people of other companies are never found here */
      const next = Object.assign({}, u);
      if (b.name !== undefined) next.name = text(b.name, 'Name');
      if (b.email !== undefined) next.email = emailOf(b.email);
      if (b.role !== undefined) next.role = b.role === 'admin' ? 'admin' : 'member';
      if (b.perm !== undefined) next.perm = permOf(b.perm);
      if (next.role === 'admin' && u.role !== 'admin' && planOf(await tx.getOrg(dev.org)).tier === 'free') throw upgrade('The free plan has one admin.');
      if (next.role === 'admin') next.perm = {};
      if (b.blocked !== undefined) next.blocked = !!b.blocked;
      if (next.blocked && id === dev.userId) throw bad('You cannot block yourself.');
      if (!all.some((x) => { const y = x.id === id ? next : x; return y.role === 'admin' && !y.blocked; })) throw bad('There must be at least one active admin.');
      if (key) { await checkPinFree(tx, dev.org, key, id, true); next.pinKey = key; }
      await tx.updateUser(next);
      if (next.blocked || (key && id !== dev.userId)) await tx.revokeUserDevices(id, dev.id); /* their phones must log in again */
      await co.putDoc('team', id, teamDoc(next), dev.id, false);
      await co.logEvent(dev.id, 'Changed ' + next.name);
      return next;
    });
    return send(res, 200, { user: publicUser(out) });
  }

  async function removeUser(req, res, dev, id) {
    await store.transaction(async (tx) => {
      const co = tx.org(dev.org), all = await co.listUsers(), u = all.find((x) => x.id === id);
      if (!u) throw bad('Person not found.', 404); /* people of other companies are never found here */
      if (id === dev.userId) throw bad('You cannot remove yourself.');
      if (!all.some((x) => x.id !== id && x.role === 'admin' && !x.blocked)) throw bad('There must be at least one active admin.');
      await tx.revokeUserDevices(id, '');
      await tx.deleteUser(id);
      await co.putDoc('team', id, teamDoc(u), dev.id, true);
      /* the person goes, their entries stay: remember the name so those entries still say who made them */
      const sd = await co.getDoc('settings', 'main'), settings = Object.assign({}, sd && sd.data, { id: 'main' });
      settings.former = Object.assign({}, settings.former, { [id]: u.name });
      await co.putDoc('settings', 'main', settings, dev.id, false);
      await co.logEvent(dev.id, 'Removed ' + u.name);
    });
    return send(res, 200, { ok: true });
  }

  /* everything this company has, as one JSON file: every record (also of removed people), the people and the activity log */
  async function exportAll(res, dev) {
    const co = store.org(dev.org), docs = [];
    for (let since = 0; ;) {
      const page = await co.docsSince(since, 500); if (!page.length) break;
      page.forEach((d) => docs.push({ coll: d.coll, id: d.id, rev: d.rev, deleted: !!d.deleted, data: d.data }));
      since = page[page.length - 1].seq; if (page.length < 500) break;
    }
    const o = await store.getOrg(dev.org);
    send(res, 200, { app: 'ledgerflow-export', company: o ? o.name : '', exportedAt: new Date().toISOString(), docs, users: (await co.listUsers()).map(publicUser), events: await co.listEvents() });
  }

  async function changeOwnPin(req, res, dev) {
    const b = await readBody(req);
    const o = await store.getOrg(dev.org), u = await store.getUser(dev.userId), key = 'pin:' + u.id;
    await allowAttempt(key);
    const right = equal(pinKey(String(b.current || ''), o.pinSalt), u.pinKey);
    await noteResult(key, right);
    if (!right) return send(res, 400, { error: 'Your current PIN is wrong.' });
    const next = pinKey(pinOf(b.pin), o.pinSalt);
    await store.transaction(async (tx) => {
      await checkPinFree(tx, dev.org, next, u.id, u.role === 'admin');
      await tx.updateUser(Object.assign({}, u, { pinKey: next }));
      await tx.revokeUserDevices(u.id, dev.id);
      await tx.org(dev.org).logEvent(dev.id, u.name + ' changed their PIN');
    });
    return send(res, 200, { ok: true });
  }

  /* the owner of the service (not a customer) sets who is Premium. The key comes from OWNER_KEY, or is made once and printed when the server starts. */
  async function ownerKey() { let k = process.env.OWNER_KEY || await store.metaGet('owner_key'); if (!k) { k = rid(12); await store.metaSet('owner_key', k); } return String(k); }
  async function ownerCall(route, req, res, ip) {
    if (limited('owner:' + ip, 20)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const b = route === 'POST /api/owner/plan' ? await readBody(req) : {};
    const given = Buffer.from(String(req.headers['x-owner-key'] || b.key || '')), want = Buffer.from(await ownerKey());
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return send(res, 401, { error: 'Wrong owner key.' });
    if (route === 'GET /api/owner/companies') return send(res, 200, { companies: (await store.listOrgs()).map((o) => ({ id: o.id, name: o.name, created: o.created, people: o.people, admin: o.admin, plan: planOf(o) })) });
    const o = await store.getOrg(String(b.company || ''));
    if (!o) return send(res, 404, { error: 'Company not found.' });
    const tier = b.tier === 'premium' ? 'premium' : 'free', until = String(b.until || '');
    if (tier === 'premium' && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return send(res, 400, { error: 'Give the last day of Premium as YYYY-MM-DD.' });
    await store.setPlan(o.id, tier === 'premium' ? { tier, until } : {});
    await store.org(o.id).logEvent('', 'Plan set to ' + tier + (tier === 'premium' ? ' until ' + until : ''));
    return send(res, 200, { ok: true, plan: planOf({ plan: tier === 'premium' ? { tier, until } : {} }) });
  }

  return {
    ownerKey,
    isPremium: async (orgId) => planOf(await store.getOrg(orgId)).tier === 'premium',
    /* routes that need no sign-in */
    async open(route, req, res, ip) {
      if (route === 'GET /api/owner/companies' || route === 'POST /api/owner/plan') { await ownerCall(route, req, res, ip); return true; }
      if (route !== 'POST /api/signup' && route !== 'POST /api/login' && route !== 'POST /api/otp/send') return false;
      if (limited('account:' + ip, Number(process.env.ACCOUNT_IP_LIMIT) || 30)) { /* a whole office may share one address; guessing is stopped per mobile number below */ send(res, 429, { error: 'Too many tries. Wait a minute.' }); return true; }
      await (route === 'POST /api/signup' ? signup(req, res) : route === 'POST /api/otp/send' ? otpSend(req, res, ip) : login(req, res));
      return true;
    },
    /* routes for a signed-in device */
    async signedIn(route, req, res, url, dev) {
      const m = url.pathname.match(/^\/api\/users\/([\w-]+)$/);
      if (route === 'GET /api/plan') { if (!dev.org) send(res, 200, { plan: { enabled: false, tier: 'premium', until: '', employees: null, contact: '' }, people: 0 }); else { const co = store.org(dev.org), all = await co.listUsers(); send(res, 200, { plan: planOf(await store.getOrg(dev.org)), admins: all.filter((x) => x.role === 'admin').length, employees: all.filter((x) => x.role !== 'admin').length }); } return true; }
      if (route === 'POST /api/logout') { await store.org(dev.org).revokeDevice(dev.id); send(res, 200, { ok: true }); return true; }
      if (url.pathname !== '/api/users' && url.pathname !== '/api/export' && !m && route !== 'POST /api/me/pin') return false;
      if (!dev.org) { send(res, 403, { error: 'Log in with a company account to do that.' }); return true; }
      if (route === 'POST /api/me/pin' && dev.userId) { await changeOwnPin(req, res, dev); return true; }
      if (dev.role !== 'admin') { send(res, 403, { error: 'Only your admin can do that.' }); return true; }
      if (route === 'GET /api/export') await exportAll(res, dev);
      else if (route === 'GET /api/users') send(res, 200, { users: (await store.org(dev.org).listUsers()).map(publicUser) });
      else if (route === 'POST /api/users') await addUser(req, res, dev);
      else if (req.method === 'POST' && m) await changeUser(req, res, dev, m[1]);
      else if (req.method === 'DELETE' && m) await removeUser(req, res, dev, m[1]);
      else send(res, 404, { error: 'Unknown request.' });
      return true;
    }
  };
};
