/* LedgerFlow live sync client: keeps this phone and the shared server in step. The app always works offline first. */
(function () {
  const ORDER = ['contacts', 'team', 'settings', 'categories', 'receivables', 'payables', 'payments', 'expenses'];
  const ADMIN_COLLS = ['team', 'settings', 'categories'];
  const BUSINESS = ['contacts', 'receivables', 'payables', 'payments', 'expenses'];
  let running = false, debounce = null, started = false, adminCache = null, adminAt = 0;
  const listeners = [];
  const L = () => S.state.live;

  /* ---- fingerprints, so only changed records are sent ---- */
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  const sigOf = (d) => hash(stable(d));

  /* ---- records as the server sees them ---- */
  function listDocs(coll) {
    const s = S.state;
    if (coll === 'settings') return [{ id: 'main', company: s.settings.company, currency: s.settings.currency, invoicePrefix: s.settings.invoicePrefix, billPrefix: s.settings.billPrefix, assignNew: s.settings.assignNew || 'creator', former: s.settings.former || {} }];
    if (coll === 'categories') return [{ id: 'main', list: s.categories.slice() }];
    return s[coll];
  }
  function setDoc(coll, data) {
    const s = S.state;
    if (coll === 'settings') { ['company', 'currency', 'invoicePrefix', 'billPrefix', 'assignNew', 'former'].forEach((k) => { if (data[k] !== undefined) s.settings[k] = data[k]; }); return; }
    if (coll === 'categories') { s.categories = (data.list || []).slice(); return; }
    const arr = s[coll], i = arr.findIndex((x) => x.id === data.id);
    if (i >= 0) arr[i] = data; else arr.push(data);
  }
  function removeDoc(coll, id) { const arr = S.state[coll]; if (Array.isArray(arr)) { const i = arr.findIndex((x) => x.id === id); if (i >= 0) arr.splice(i, 1); } }
  const getLocal = (coll, id) => listDocs(coll).find((x) => x.id === id);
  const mark = (coll, id, rev, sig) => { const l = L(); (l.sig[coll] = l.sig[coll] || {})[id] = sig; (l.rev[coll] = l.rev[coll] || {})[id] = rev; };
  const revOf = (coll, id) => ((L().rev[coll] || {})[id]) || 0;

  function collect() {
    const admin = L().role === 'admin', out = [];
    ORDER.forEach((coll) => {
      if (!admin && ADMIN_COLLS.includes(coll)) return;
      if (coll === 'team' && L().account) return;   /* people are managed through the account screens */
      const sigs = L().sig[coll] || {};
      listDocs(coll).forEach((d) => { const sg = sigOf(d); if (sigs[d.id] !== sg) out.push({ coll, id: d.id, baseRev: revOf(coll, d.id), data: d, sig: sg }); });
    });
    return out;
  }
  const pendingCount = () => (L().token ? collect().length : 0);

  function describe(coll, d) {
    const cur = S.state.settings.currency;
    if (coll === 'payments') return 'Payment of ' + cur + ' ' + d.amount;
    if (coll === 'receivables' || coll === 'payables') return (coll === 'receivables' ? 'Invoice ' : 'Bill ') + (d.doc || d.id);
    if (coll === 'contacts') return 'Contact ' + (d.name || d.id);
    if (coll === 'expenses') return 'Expense ' + cur + ' ' + d.amount;
    return coll + ' ' + d.id;
  }
  function reject(coll, d, reason) {
    const l = L(); l.rejected.unshift({ at: new Date().toISOString(), text: describe(coll, d) + ': ' + reason }); l.rejected = l.rejected.slice(0, 30);
  }

  /* ---- talking to the server ---- */
  function normalizeUrl(u) {
    if (S.lockedServer) return S.lockedServer; /* the APK cannot be pointed anywhere else */
    u = String(u || '').trim().replace(/\/+$/, '');
    if (!u) throw new Error('Enter the server address.');
    if (!/^https?:\/\//i.test(u)) u = (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:|$)/i.test(u) ? 'http://' : 'https://') + u;
    return u;
  }
  async function api(method, url, body, opt) {
    const l = L(), o = opt || {}, ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (!o.noAuth) headers.Authorization = 'Bearer ' + (o.token || l.token);
      const r = await fetch((o.base || l.serverUrl) + url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; throw e; }
      return j;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('The server did not answer in time.');
      if (e instanceof TypeError) throw new Error('Cannot reach the server. Check the address and your connection.');
      throw e;
    } finally { clearTimeout(timer); }
  }

  async function pushAll() {
    const changes = collect(); if (!changes.length) return 0;
    let i = 0;
    while (i < changes.length) {
      const part = []; let size = 0;
      while (i < changes.length && part.length < 40 && (part.length === 0 || size < 3e6)) { size += stable(changes[i].data).length; part.push(changes[i++]); }
      const res = await api('POST', '/api/push', { changes: part.map((c) => ({ coll: c.coll, id: c.id, baseRev: c.baseRev, data: c.data })) });
      res.results.forEach((r, k) => {
        const c = part[k];
        if (r.status === 'ok') {
          if (r.data) { setDoc(c.coll, r.data); mark(c.coll, c.id, r.rev, sigOf(getLocal(c.coll, c.id) || r.data)); } else mark(c.coll, c.id, r.rev, c.sig);
        } else if (r.status === 'conflict') {
          if (r.data) { setDoc(c.coll, r.data); mark(c.coll, c.id, r.rev, sigOf(getLocal(c.coll, c.id) || r.data)); }
        } else if (c.coll === 'payments') {
          removeDoc('payments', c.id); reject(c.coll, c.data, r.reason);
        } else {
          if (r.data) { setDoc(c.coll, r.data); mark(c.coll, c.id, r.rev, sigOf(getLocal(c.coll, c.id) || r.data)); } else mark(c.coll, c.id, revOf(c.coll, c.id), c.sig);
          reject(c.coll, c.data, r.reason);
        }
      });
    }
    return changes.length;
  }

  async function pullAll() {
    let changed = 0;
    for (;;) {
      const out = await api('GET', '/api/state?since=' + L().cursor + '&limit=200');
      out.changes.forEach((c) => {
        if (c.rev <= revOf(c.coll, c.id)) return;
        const local = getLocal(c.coll, c.id), had = (L().sig[c.coll] || {})[c.id];
        if (local && had !== undefined && sigOf(local) !== had) return;   /* edited here and not sent yet: the next send settles it */
        if (c.deleted) { removeDoc(c.coll, c.id); mark(c.coll, c.id, c.rev, ''); }
        else { setDoc(c.coll, c.data); mark(c.coll, c.id, c.rev, sigOf(getLocal(c.coll, c.id))); }
        changed++;
      });
      L().cursor = out.seq;
      if (!out.more) break;
    }
    return changed;
  }

  /* invoice and bill numbers carry on from the highest one anyone has used */
  function fixCounters() {
    const st = S.state.settings;
    const top = (arr, prefix) => arr.reduce((m, r) => { const d = String(r.doc || ''); const t = d.startsWith(prefix) ? d.slice(prefix.length) : ''; return /^\d+$/.test(t) ? Math.max(m, Number(t)) : m; }, 0);
    st.nextInv = Math.max(st.nextInv || 1, top(S.state.receivables, st.invoicePrefix) + 1);
    st.nextBill = Math.max(st.nextBill || 1, top(S.state.payables, st.billPrefix) + 1);
    if (!S.state.team.length) S.state.team.push({ id: 'admin', name: 'Admin', role: 'admin', blocked: false, perm: {} });
    if (!S.state.team.some((t) => t.id === S.state.me)) S.state.me = S.state.team[0].id;
    const a = L().account;
    if (a) { S.state.me = a.userId; const u = S.state.team.find((t) => t.id === a.userId); if (u) { L().role = u.role === 'admin' ? 'admin' : 'device'; if (u.mobile) a.mobile = u.mobile; } }
  }

  function emit(info) { listeners.forEach((f) => { try { f(info); } catch (e) { /* a listener must not stop syncing */ } }); }

  let inflight = null;
  function sync() {
    const l = L(); if (!l.token) return Promise.resolve();
    if (running) return inflight;
    running = true; emit({ syncing: true });
    inflight = run(l).finally(() => { running = false; });
    return inflight;
  }
  async function run(l) {
    try {
      const before = S.newFollowUps().length;
      const pushed = await pushAll();
      const pulled = await pullAll();
      fixCounters();
      l.lastSync = new Date().toISOString(); l.lastError = '';
      S.saveQuiet();
      emit({ pushed, pulled, newFollow: S.newFollowUps().length > before });
    } catch (e) {
      if (e.status === 401 && l.account && L() === l) { /* blocked, PIN reset or removed: lock the app until they log in again */
        l.token = ''; l.lastError = 'Please log in again.'; S.signOut(); S.saveQuiet(); emit({ expired: true }); return;
      }
      l.lastError = e.status === 401 ? 'This device was removed from the server. Pair it again.' : e.message;
      S.saveQuiet(); emit({ error: l.lastError });
    }
  }
  function touch() { if (!L().token) return; emit({ queued: true }); clearTimeout(debounce); debounce = setTimeout(sync, 800); }
  /* what the person should be told about their data: 'local' = this phone only, 'saved' = everything is on the server */
  function status() {
    const l = L(); if (!l.token) return { state: 'local', n: 0 };
    const n = pendingCount();
    if (running && n) return { state: 'syncing', n };
    if (l.lastError) return { state: n ? 'unsaved' : 'error', n };
    return n ? { state: 'waiting', n } : { state: 'saved', n: 0 };
  }
  let safetyHook = null;
  function safetyCopy(why) { try { if (safetyHook) safetyHook(S.exportAll(), why); } catch (e) { /* the copy is a bonus; never stop the log-out for it */ } }
  function start() {
    if (started) return; started = true;
    setInterval(() => { if (L().token) sync(); }, 30000);
    /* leaving the app (home button, another app, closing the tab): send whatever is waiting right now */
    document.addEventListener('visibilitychange', () => { if (L().token && (!document.hidden || pendingCount())) sync(); });
    window.addEventListener('pagehide', () => { if (L().token && pendingCount()) sync(); });
    window.addEventListener('online', () => { if (L().token) sync(); });
    if (L().token) sync();
  }

  /* ---- connecting ---- */
  async function probe(url) {
    const base = normalizeUrl(url), h = await api('GET', '/api/health', null, { base, noAuth: true });
    if (!h.ok || h.app !== 'ledgerflow-sync') throw new Error('That address is not a LedgerFlow sync server.');
    return { base, needsSetup: h.needsSetup, seq: h.seq, serverId: h.serverId };
  }
  const hasLocalData = () => BUSINESS.some((c) => S.state[c].length);
  async function connect(url, code, name) {
    const p = await probe(url);
    if (!String(code || '').trim()) throw new Error(p.needsSetup ? 'Enter the setup code shown when the server started.' : 'Enter the pairing code from the admin.');
    const r = await api('POST', p.needsSetup ? '/api/setup' : '/api/pair', p.needsSetup ? { setupCode: code, name } : { code, name }, { base: p.base, noAuth: true });
    const l = L(), sameServer = l.serverId && l.serverId === p.serverId;
    let adopted = false;
    if (!sameServer) {
      l.cursor = 0; l.rev = {}; l.sig = {}; l.rejected = [];
      if (p.seq > 0) {   /* the server already holds the company data: this phone takes it over */
        BUSINESS.forEach((c) => { S.state[c] = []; }); S.state.team = []; adopted = true;
      }
    }
    Object.assign(l, { serverUrl: p.base, serverId: p.serverId, token: r.token, deviceId: r.deviceId, deviceName: name, role: r.role, kind: r.kind, lastError: '' });
    S.saveQuiet();
    await sync();
    return { adopted, role: r.role, firstDevice: p.needsSetup };
  }
  function disconnect() { Object.assign(L(), { token: '', deviceId: '', role: '', lastError: '' }); adminCache = null; S.saveQuiet(); emit({ disconnected: true }); }

  /* ---- company accounts ---- */
  async function accountServer(url) {
    const base = normalizeUrl(url), h = await api('GET', '/api/health', null, { base, noAuth: true });
    if (!h.ok || h.app !== 'ledgerflow-sync') throw new Error('That address is not a LedgerFlow sync server.');
    if (!h.accounts) throw new Error('This server is an older version without company accounts. Update the server first.');
    return { base, serverId: h.serverId };
  }
  const deviceName = () => (/iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android phone' : 'Web browser');
  async function enter(p, r, pin, carry, confirmReplace) {
    const l = L(), a = l.account;
    const same = !!a && a.userId === r.user.id && l.serverId === p.serverId;
    if (!same && !carry && confirmReplace && hasLocalData()) {
      /* records made on this phone that the company does not have: add them to the company (admins), or keep a copy file before they are replaced */
      const how = confirmReplace(r.user.role === 'admin');
      if (!how) { await api('POST', '/api/logout', {}, { base: p.base, token: r.token }).catch(() => {}); return null; }
      if (how === 'carry') carry = true; else safetyCopy('replace');
    }
    const now = S.beginAccount(r, pin, { keep: same, carry });
    if (!same) { now.cursor = 0; now.rev = {}; now.sig = {}; now.rejected = []; }
    Object.assign(now, { serverUrl: p.base, serverId: p.serverId, token: r.token, deviceId: r.deviceId, deviceName: deviceName(), role: r.role, kind: r.kind, lastError: '' });
    adminCache = null; S.saveQuiet();
    if (inflight) await inflight;
    try { if (!same) await pullAll(); } catch (e) { /* the next sync tries again */ }
    await sync();
    S.save();
    return { ok: true };
  }
  async function signup(url, data, carry) {
    const p = await accountServer(url);
    const r = await api('POST', '/api/signup', Object.assign({ deviceName: deviceName() }, data), { base: p.base, noAuth: true });
    return enter(p, r, data.pin, carry);
  }
  async function login(url, data, confirmReplace) {
    const p = await accountServer(url);
    const r = await api('POST', '/api/login', Object.assign({ deviceName: deviceName() }, data), { base: p.base, noAuth: true });
    return r.choose ? r : enter(p, r, data.pin, false, confirmReplace);
  }
  /* asks the server to SMS a 6-digit code to a mobile number; url is empty when this phone is already connected */
  async function otpSend(url, mobile) {
    const base = String(url || '').trim() ? (await accountServer(url)).base : L().serverUrl;
    return api('POST', '/api/otp/send', { mobile }, { base, noAuth: true });
  }
  /* everything the company has on the server (also records of removed people), as a JSON object for an admin to keep */
  const serverCopy = () => api('GET', '/api/export');
  async function changePin(current, pin) { await api('POST', '/api/me/pin', { current, pin }); S.setLocalPin(pin); }
  async function addUser(d) { const r = await api('POST', '/api/users', d); await sync(); return r; }
  async function removeUser(id) { const r = await api('DELETE', '/api/users/' + id); await sync(); return r; }
  async function updateUser(id, d) { const r = await api('POST', '/api/users/' + id, d); await sync(); return r; }
  async function logout() {
    await sync();
    if (L().token && pendingCount()) {
      if (!confirm('Some changes could not be sent to the server. Log out anyway and lose them?')) return false;
      safetyCopy('logout'); /* a file with everything on this phone, in case they are needed */
    }
    if (L().token) await api('POST', '/api/logout', {}).catch(() => {});
    adminCache = null; S.leaveAccount(); return true;
  }

  /* a one-time login that ended: send what is waiting, end this device's session on the server, keep the phone's records */
  async function forgetSession() {
    try { await sync(); } catch (e) { /* offline: the records stay on the phone and go next time */ }
    if (L().token) await api('POST', '/api/logout', {}).catch(() => {});
    disconnect();
  }

  /* ---- admin tools (admin devices only) ---- */
  async function loadAdmin(force) {
    if (!L().token || L().role !== 'admin') return null;
    if (!force && adminCache && Date.now() - adminAt < 4000) return adminCache;
    try {
      const [d, c] = await Promise.all([api('GET', '/api/devices'), api('GET', '/api/conflicts')]);
      adminCache = { devices: d.devices, conflicts: c.conflicts };
    } catch (e) { adminCache = { devices: [], conflicts: [], error: e.message }; }
    adminAt = Date.now();
    return adminCache;
  }

  /* the company's plan (free or premium), asked from the server; null until it has been loaded */
  let planInfo = null, planAt = 0;
  async function loadPlan(force) {
    if (!L().token || !L().account) { planInfo = null; return null; }
    if (!force && planInfo && Date.now() - planAt < 30000) return planInfo;
    try { planInfo = await api('GET', '/api/plan'); planAt = Date.now(); } catch (e) { /* keep what we knew: a failed check never locks anything */ }
    return planInfo;
  }

  window.Live = {
    loadPlan, plan: () => planInfo,
    forgetSession,
    signup, login, logout, changePin, addUser, updateUser, removeUser, otpSend,
    status, serverCopy, unsent: () => collect().length, safety: (why) => safetyCopy(why), onSafety: (f) => { safetyHook = f; },
    start, touch, sync, probe, connect, disconnect, loadAdmin, hasLocalData, pendingCount,
    onChange: (f) => listeners.push(f),
    cached: () => adminCache,
    codes: (kind) => api('POST', '/api/codes', { kind }),
    revoke: async (id) => { await api('DELETE', '/api/devices/' + id); adminCache = null; },
    resolve: async (id, keep) => { await api('POST', '/api/conflicts/' + id, { keep }); adminCache = null; await sync(); },
    clearRejected: () => { L().rejected = []; S.saveQuiet(); },
    isRunning: () => running
  };
})();
