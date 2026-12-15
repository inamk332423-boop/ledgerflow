/* LedgerFlow data layer: local-first store + all money rules. */
(function () {
  const KEY = 'ledgerflow.v1';
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  const today = () => new Date().toISOString().slice(0, 10);
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  /* ---- permissions: what each person may open and do ---- */
  const PERMS = [
    ['Screens', [['view_dashboard', 'Dashboard totals'], ['view_receivables', 'Receivables'], ['view_payables', 'Payables'], ['view_expenses', 'Expenses (their own)'], ['view_contacts', 'Contacts'], ['view_reports', 'Reports']]],
    ['Jobs', [['create_records', 'Create receivables and payables'], ['add_contacts', 'Add and edit clients and suppliers'], ['record_payments', 'Record payments (cash or bank)'], ['approve_expenses', 'Approve expenses'], ['export', 'Download CSV reports'], ['view_all', 'See all records, not only assigned ones']]]
  ];
  const ALL_PERMS = PERMS.reduce((a, g) => a.concat(g[1].map((p) => p[0])), []);
  const PRESETS = {
    none: { label: 'No access', perm: [] },
    field: { label: 'Field staff', perm: ['view_receivables', 'record_payments', 'view_expenses'] },
    sales: { label: 'Sales', perm: ['view_dashboard', 'view_receivables', 'view_contacts', 'add_contacts', 'create_records', 'record_payments', 'view_expenses'] },
    accounts: { label: 'Accounts', perm: ['view_dashboard', 'view_receivables', 'view_payables', 'view_expenses', 'view_contacts', 'view_reports', 'create_records', 'add_contacts', 'record_payments', 'export', 'view_all'] }
  };
  const permObj = (list) => { const o = {}; list.forEach((k) => { o[k] = 1; }); return o; };
  const pinCheck = (pin) => { if (!/^\d{4,6}$/.test(String(pin || ''))) throw new Error('PIN must be 4 to 6 digits.'); };
  function cyrb53(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  const hashPin = (pin, salt) => cyrb53(salt + ':' + pin);
  /* Every person in a company needs a different PIN (blocked people count too, they may be unblocked later).
     Only the person's own admin sees whose PIN it is; a staff member changing their own PIN gets a plain message. */
  function pinTaken(pin, exceptId) {
    return state.team.find((t) => t.id !== exceptId && t.pinHash && hashPin(pin, t.salt) === t.pinHash) || null;
  }
  function pinUnique(pin, exceptId) {
    const other = pinTaken(pin, exceptId); if (!other) return;
    throw new Error(S.isAdmin() ? 'That PIN is already used by ' + other.name + '. Every person needs a different PIN.' : 'Choose a different PIN.');
  }
  const activeAdmins = () => state.team.filter((t) => t.role === 'admin' && !t.blocked);
  function defaultAssignee() {
    const a = state.settings.assignNew;
    return a && a !== 'creator' && state.team.some((t) => t.id === a) ? a : state.me;
  }

  /* Which server the app talks to:
     - the Android app (APK) and the live website: only the live server, and the address cannot be changed
     - development: when the app is opened from this computer or a private network address (localhost, 192.168.x.x ...),
       it talks to the server that served it, so `npm run server` just works */
  const PROD_SERVER = 'https://ledgerapi.mypaperlessoffice.org';
  const HOST = typeof location !== 'undefined' ? location.hostname : '';
  const IS_APK = !!(typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  const IS_DEV = !IS_APK && /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(HOST);
  const DEFAULT_SERVER = IS_DEV ? location.origin : PROD_SERVER;
  const LOCKED_SERVER = IS_APK ? PROD_SERVER : '';
  const LIVE_DEFAULTS = () => ({ serverUrl: DEFAULT_SERVER, token: '', serverId: '', deviceId: '', deviceName: '', role: '', kind: '', account: null, cursor: 0, rev: {}, sig: {}, lastSync: '', lastError: '', rejected: [] });
  function nextReceiptNo() {
    let max = state.payments.length;
    state.payments.forEach((p) => { const m = String(p.no || '').match(/(\d+)$/); if (m) max = Math.max(max, Number(m[1])); });
    return 'RCPT-' + String(max + 1).padStart(5, '0');
  }

  function nextExpenseNo() {
    let max = state.expenses.length;
    state.expenses.forEach((e) => { const m = String(e.no || '').match(/(d+)$/); if (m) max = Math.max(max, Number(m[1])); });
    return 'EXP-' + String(max + 1).padStart(5, '0');
  }

  function defaults() {
    return {
      settings: { company: 'My Company', currency: 'SAR', countryCode: '966', invoicePrefix: 'INV-', billPrefix: 'BILL-', nextInv: 1, nextBill: 1 },
      team: [{ id: 'admin', name: 'Admin', role: 'admin' }],
      me: 'admin',
      contacts: [], receivables: [], payables: [], payments: [], expenses: [],
      categories: ['Travel', 'Food', 'Office', 'Utilities', 'Fuel', 'Other'],
      profiles: [], batches: [], activity: [],
      live: LIVE_DEFAULTS(), seenFollow: {}, localOnly: false
    };
  }

  let state;
  try { state = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}'));
    if (state.settings && state.settings.currency === 'Rs') state.settings.currency = 'SAR'; }
  catch (e) { state = defaults(); }

  function migrate() {
    state.team.forEach((t) => {
      t.blocked = !!t.blocked;
      if (t.role !== 'admin' && !t.perm) t.perm = permObj(PRESETS.sales.perm);
    });
    if (!state.team.some((t) => t.id === state.me)) state.me = state.team[0].id;
    state.live = Object.assign(LIVE_DEFAULTS(), state.live);
    if (LOCKED_SERVER) state.live.serverUrl = LOCKED_SERVER; /* the APK only ever talks to the live server */
  }
  migrate();
  let session = null;
  const fails = {};

  let hold = 0, dirty = false; /* a big import saves once at the end, not after every row */
  function saveQuiet() { if (hold) { dirty = true; return; } localStorage.setItem(KEY, JSON.stringify(state)); }
  function save() { if (hold) { dirty = true; return; } saveQuiet(); if (window.Live && window.Live.touch) window.Live.touch(); }
  function log(text) { state.activity.unshift({ id: uid(), at: new Date().toISOString(), by: state.me, text }); state.activity = state.activity.slice(0, 200); }

  const S = {
    get state() { return state; },
    uid, today, round2, save, saveQuiet,
    isAdmin: () => { const u = S.user(); return !!u && !u.blocked && u.role === 'admin'; },
    batch(fn) { hold++; try { return fn(); } finally { hold--; if (!hold && dirty) { dirty = false; save(); } } },
    user: () => state.team.find((t) => t.id === state.me) || state.team[0],
    /* who made an entry: someone still in the team, or a person who was removed (their name is kept so old entries still say who they were) */
    personName: (id) => { const m = state.team.find((t) => t.id === id); if (m) return m.name; const f = (state.settings.former || {})[id]; return f ? f + ' (removed)' : (id ? '(removed)' : ''); },
    can(p) { const u = S.user(); return !!u && !u.blocked && (u.role === 'admin' || !!(u.perm && u.perm[p])); },
    PERMS, PRESETS,

    /* ---- sign-in (PIN). This protects the app screens on this device, not the stored data itself. ---- */
    signedIn: () => !!session && state.team.some((t) => t.id === session && !t.blocked),
    signOut() { session = null; },
    /* open the app for the person who is logged in on this phone without the PIN: used by "keep me logged in" and the face lock */
    resume(id) {
      const u = state.team.find((t) => t.id === id); if (!u || u.blocked) return false;
      const a = state.live.account; if (a && a.userId !== id) return false;
      session = id; state.me = id; save(); return true;
    },
    isAccount: () => !!state.live.account,
    pinLenOf: (id) => { if (state.live.account && state.live.account.userId === id) return state.live.account.lock.len; const u = state.team.find((t) => t.id === id); return (u && u.pinLen) || 0; },
    hasAdminPin: () => !!state.live.account || state.team.some((t) => t.role === 'admin' && !!t.pinHash),
    firstAdminId: () => (state.team.find((t) => t.role === 'admin') || state.team[0]).id,
    setupAdminPin(pin) {
      if (S.hasAdminPin()) throw new Error('An admin PIN already exists.');
      pinCheck(pin);
      const a = state.team.find((t) => t.role === 'admin') || state.team[0];
      a.salt = uid(); a.pinHash = hashPin(pin, a.salt); a.pinLen = String(pin).length; save();
    },
    signIn(id, pin) {
      const u = state.team.find((t) => t.id === id);
      if (!u) throw new Error('Choose who is signing in.');
      if (u.blocked) throw new Error('This account is blocked. Ask the admin.');
      /* with a company account only its owner unlocks this phone; the check value stays on this phone and is never synced */
      const a = state.live.account;
      if (a && a.userId !== id) throw new Error('This phone is logged in as someone else.');
      const lock = a ? a.lock : { salt: u.salt, hash: u.pinHash, len: u.pinLen };
      if (!lock.hash) throw new Error('No PIN is set for this person yet. Ask the admin.');
      const f = fails[id] || { n: 0, until: 0 }, now = Date.now();
      if (f.until > now) throw new Error('Too many tries. Wait ' + Math.ceil((f.until - now) / 1000) + ' seconds.');
      if (hashPin(pin, lock.salt) !== lock.hash) {
        f.n++; if (f.n >= 5) { f.until = now + 30000; f.n = 0; }
        fails[id] = f; throw new Error('Wrong PIN.');
      }
      fails[id] = { n: 0, until: 0 };
      if (!a && !u.pinLen) u.pinLen = String(pin).length;
      session = id; state.me = id; save();
    },
    setPin(id, pin) {
      if (state.live.account) throw new Error('PINs of company accounts are changed on the server.');
      if (id !== state.me && !S.isAdmin()) throw new Error('Only an admin can set another person\'s PIN.');
      pinCheck(pin);
      const m = state.team.find((t) => t.id === id); if (!m) throw new Error('Person not found.');
      pinUnique(pin, id);
      m.salt = uid(); m.pinHash = hashPin(pin, m.salt); m.pinLen = String(pin).length;
      log('PIN set for ' + m.name); save();
    },
    /* a random PIN of the given length that nobody in this company uses yet */
    freePin(len) {
      len = Math.min(6, Math.max(4, Number(len) || 4));
      for (let i = 0; i < 500; i++) { const p = String(Math.floor(Math.random() * Math.pow(10, len))).padStart(len, '0'); if (!pinTaken(p, null)) return p; }
      throw new Error('No free ' + len + '-digit PIN left. Use a longer PIN.');
    },
    changeOwnPin(cur, pin) {
      const u = S.user();
      if (!u.pinHash || hashPin(cur, u.salt) !== u.pinHash) throw new Error('Your current PIN is wrong.');
      S.setPin(u.id, pin);
    },
    moneyText(n) {
      const v = Number(n) || 0;
      return state.settings.currency + ' ' + v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    },
    /* HTML version: shows the Saudi Riyal sign when currency is SAR. Only use inside innerHTML. */
    money(n) {
      const v = Number(n) || 0;
      const num = v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
      const cur = state.settings.currency;
      if (cur === 'SAR') return '<span class="sar" role="img" aria-label="Saudi riyal"></span>\u00a0' + num;
      const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
      return String(cur).replace(/[&<>"']/g, (c) => map[c]) + '\u00a0' + num;
    },
    contact: (id) => state.contacts.find((c) => c.id === id),
    contactName: (id) => (S.contact(id) || { name: '(deleted)' }).name,

    /* ---- contacts ---- */
    saveContact(data) {
      if (!S.can('add_contacts')) throw new Error('You do not have permission to add or edit contacts.');
      const name = (data.name || '').trim();
      if (!name) throw new Error('Name is required.');
      let c;
      if (data.id) {
        c = S.contact(data.id);
        Object.assign(c, { name, phone: data.phone || '', email: data.email || '', type: data.type || c.type, note: data.note || '' });
        log('Updated contact ' + name);
      } else {
        c = { id: uid(), name, phone: data.phone || '', email: data.email || '', type: data.type || 'client', note: data.note || '', extId: data.extId || '' };
        state.contacts.push(c);
        log('Added contact ' + name);
      }
      save();
      return c;
    },

    /* ---- receivables / payables (kind = 'receivables' | 'payables') ---- */
    addRecord(kind, d) {
      if (!S.can('create_records')) throw new Error('You do not have permission to create receivables or payables.');
      const total = round2(d.total);
      if (!d.contactId) throw new Error('Choose a contact.');
      if (!(total > 0)) throw new Error('Total must be greater than zero.');
      const isR = kind === 'receivables';
      const st = state.settings;
      const doc = (d.doc || '').trim() || (isR ? st.invoicePrefix + String(st.nextInv++).padStart(4, '0') : st.billPrefix + String(st.nextBill++).padStart(4, '0'));
      const rec = { id: uid(), doc, contactId: d.contactId, total, date: d.date || today(), due: d.due || d.date || today(), note: d.note || '', assignee: d.assignee || defaultAssignee(), extId: d.extId || '' };
      if (d.attachment) {
        if (String(d.attachment).length > 2100000) throw new Error('That attachment is too large (limit 1.5 MB).');
        rec.attachment = d.attachment; rec.attachmentName = d.attachmentName || 'attachment';
      }
      state[kind].push(rec);
      log((isR ? 'Receivable ' : 'Payable ') + doc + ' ' + S.moneyText(total) + ' for ' + S.contactName(rec.contactId));
      save();
      return rec;
    },
    paidOf: (kind, id) => round2(state.payments.filter((p) => p.kind === kind && p.recordId === id).reduce((a, p) => a + p.amount, 0)),
    pendingOf(kind, rec) { return round2(rec.total - S.paidOf(kind, rec.id)); },
    statusOf(kind, rec) {
      const pend = S.pendingOf(kind, rec), paid = S.paidOf(kind, rec.id);
      if (pend <= 0) return 'paid';
      if (paid > 0) return 'partial';
      return rec.due && rec.due < today() ? 'overdue' : 'open';
    },
    visible(kind) {
      const list = state[kind];
      return S.can('view_all') ? list : list.filter((r) => r.assignee === state.me || (kind === 'receivables' && r.follow && r.follow.status === 'open' && r.follow.to === state.me));
    },

    /* ---- payments: append-only ---- */
    addPayment(kind, recordId, d) {
      if (!S.can('record_payments')) throw new Error('You do not have permission to record payments.');
      const rec = state[kind].find((r) => r.id === recordId);
      if (!rec) throw new Error('Record not found.');
      const amount = round2(d.amount);
      if (!(amount > 0)) throw new Error('Amount must be greater than zero.');
      const pend = S.pendingOf(kind, rec);
      if (amount > pend) throw new Error('Amount is more than the pending balance (' + S.moneyText(pend) + ').');
      const p = { id: uid(), kind, recordId, contactId: rec.contactId, amount, date: d.date || today(), method: d.method || 'Cash', note: d.note || '', no: nextReceiptNo(), by: state.me };
      if (d.extId) p.extId = d.extId;
      if (p.method === 'Bank') p.ref = (d.ref || '').trim();
      if (d.slip) { /* a slip can come with any method: a client may send one with a cash or transfer payment */
        if (String(d.slip).length > 2100000) throw new Error('That slip file is too large (limit 1.5 MB).');
        p.slip = d.slip; p.slipName = d.slipName || 'slip';
      }
      state.payments.push(p);
      log('Payment ' + p.no + ' ' + S.moneyText(amount) + ' against ' + rec.doc);
      try { save(); } catch (e) {
        state.payments.pop(); state.activity.shift();
        throw new Error('Device storage is full. Download a backup, then remove old slips or data.');
      }
      return p;
    },

    /* ---- expenses ---- */
    nextExpenseNo,
    addExpense(d) {
      if (!S.can('view_expenses')) throw new Error('You do not have permission to add expenses.');
      const amount = round2(d.amount);
      if (!(amount > 0)) throw new Error('Amount must be greater than zero.');
      const e = { id: uid(), no: nextExpenseNo(), amount, category: d.category || 'Other', date: d.date || today(), note: d.note || '', ref: String(d.ref || '').trim(), by: state.me, status: S.can('approve_expenses') ? 'approved' : 'pending' };
      if (d.extId) e.extId = d.extId;
      if (d.invoice) {
        if (String(d.invoice).length > 2100000) throw new Error('That invoice file is too large (limit 1.5 MB).');
        e.invoice = d.invoice; e.invoiceName = d.invoiceName || 'invoice';
      }
      state.expenses.push(e);
      log('Expense ' + S.moneyText(amount) + ' (' + e.category + ')' + (e.status === 'pending' ? ' sent for approval' : ''));
      try { save(); } catch (err) {
        state.expenses.pop(); state.activity.shift();
        throw new Error('Device storage is full. Download a backup, then remove old attachments or data.');
      }
      return e;
    },
    setExpenseStatus(id, status) {
      if (!S.can('approve_expenses')) throw new Error('You do not have permission to approve expenses.');
      const e = state.expenses.find((x) => x.id === id);
      if (e) { e.status = status; log('Expense ' + status); save(); }
    },
    visibleExpenses() {
      return S.can('approve_expenses') ? state.expenses : state.expenses.filter((e) => e.by === state.me);
    },

    /* ---- totals / aging / reports ---- */
    totals() {
      const sum = (kind) => round2(S.visible(kind).reduce((a, r) => a + Math.max(0, S.pendingOf(kind, r)), 0));
      const month = today().slice(0, 7);
      const exp = round2(S.visibleExpenses().filter((e) => e.date.startsWith(month) && e.status !== 'rejected').reduce((a, e) => a + e.amount, 0));
      const rec = sum('receivables'), pay = sum('payables');
      return { receivable: rec, payable: pay, net: round2(rec - pay), expenses: exp };
    },
    aging(kind) {
      const b = { 'Not due': 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
      const t = new Date(today());
      S.visible(kind).forEach((r) => {
        const pend = S.pendingOf(kind, r);
        if (pend <= 0) return;
        const days = Math.floor((t - new Date(r.due || r.date)) / 86400000);
        const k = days <= 0 ? 'Not due' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
        b[k] = round2(b[k] + pend);
      });
      return b;
    },
    expenseBy(field) {
      const out = {};
      S.visibleExpenses().filter((e) => e.status !== 'rejected').forEach((e) => {
        const k = field === 'by' ? S.personName(e.by) : e.category;
        out[k] = round2((out[k] || 0) + e.amount);
      });
      return out;
    },
    monthlyTrend(n = 6) {
      const out = [];
      const d = new Date(); d.setDate(1);
      for (let i = n - 1; i >= 0; i--) {
        const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
        const key = m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0');
        out.push({
          key,
          expenses: round2(S.visibleExpenses().filter((e) => e.date.startsWith(key) && e.status !== 'rejected').reduce((a, e) => a + e.amount, 0)),
          received: round2(state.payments.filter((p) => p.kind === 'receivables' && p.date.startsWith(key)).reduce((a, p) => a + p.amount, 0)),
          paid: round2(state.payments.filter((p) => p.kind === 'payables' && p.date.startsWith(key)).reduce((a, p) => a + p.amount, 0))
        });
      }
      return out;
    },

    /* ---- team / settings (admin only) ---- */
    addMember(name, role, pin, preset) {
      if (state.live.account) throw new Error('People of company accounts are added on the server.');
      if (!S.isAdmin()) throw new Error('Only an admin can add team members.');
      name = (name || '').trim();
      if (!name) throw new Error('Name is required.');
      pinCheck(pin);
      pinUnique(pin, null);
      const isA = role === 'admin';
      const m = { id: uid(), name, role: isA ? 'admin' : 'member', blocked: false, perm: isA ? {} : permObj((PRESETS[preset] || PRESETS.field).perm) };
      m.salt = uid(); m.pinHash = hashPin(pin, m.salt); m.pinLen = String(pin).length;
      state.team.push(m); log('Added team member ' + name); save();
      return m;
    },
    saveAccess(id, role, keys) {
      if (!S.isAdmin()) throw new Error('Only an admin can change access.');
      const m = state.team.find((t) => t.id === id); if (!m) throw new Error('Person not found.');
      const toAdmin = role === 'admin';
      if (m.role === 'admin' && !toAdmin && activeAdmins().filter((a) => a.id !== id).length === 0) throw new Error('There must be at least one active admin.');
      m.role = toAdmin ? 'admin' : 'member';
      m.perm = permObj((keys || []).filter((k) => ALL_PERMS.includes(k)));
      log('Changed access for ' + m.name); save();
    },
    setBlocked(id, flag) {
      if (!S.isAdmin()) throw new Error('Only an admin can block people.');
      const m = state.team.find((t) => t.id === id); if (!m) throw new Error('Person not found.');
      if (id === state.me) throw new Error('You cannot block yourself.');
      if (flag && m.role === 'admin' && activeAdmins().filter((a) => a.id !== id).length === 0) throw new Error('There must be at least one active admin.');
      m.blocked = !!flag; log((flag ? 'Blocked ' : 'Unblocked ') + m.name); save();
    },
    /* Takes a person off the team. Records that were theirs go back to the admin; their old entries keep showing as "(removed)". */
    removeMember(id) {
      if (!S.isAdmin()) throw new Error('Only an admin can remove people.');
      const m = state.team.find((t) => t.id === id); if (!m) throw new Error('Person not found.');
      if (id === state.me) throw new Error('You cannot remove yourself.');
      if (m.role === 'admin' && !m.blocked && activeAdmins().filter((a) => a.id !== id).length === 0) throw new Error('There must be at least one active admin.');
      S.reassignFrom(id);
      state.settings.former = Object.assign({}, state.settings.former, { [id]: m.name });
      state.team = state.team.filter((t) => t.id !== id); log('Removed ' + m.name); save();
    },
    reassignFrom(id) {
      ['receivables', 'payables'].forEach((k) => state[k].forEach((r) => { if (r.assignee === id) r.assignee = state.me; if (r.follow && r.follow.to === id) delete r.follow; }));
      save();
    },
    /* ---- follow-up jobs: the admin asks a team member to chase a client for payment ---- */
    assignFollowUp(id, memberId, due, note) {
      if (!S.isAdmin()) throw new Error('Only an admin can assign follow-ups.');
      const r = state.receivables.find((x) => x.id === id), m = state.team.find((t) => t.id === memberId);
      if (!r || !m) throw new Error('Record or person not found.');
      if (m.blocked) throw new Error(m.name + ' is blocked.');
      if (S.pendingOf('receivables', r) <= 0) throw new Error('This receivable is already paid.');
      const prev = r.follow && r.follow.status === 'open' ? r.follow : null;
      const at = new Date().toISOString();
      r.follow = { to: memberId, by: state.me, at, due: due || today(), note: (note || '').trim(), status: 'open', updates: prev ? prev.updates : [] };
      r.follow.updates.push({ at, by: state.me, text: (prev ? 'Reassigned to ' : 'Assigned to ') + m.name + (r.follow.note ? ': ' + r.follow.note : '') });
      log('Follow-up on ' + r.doc + ' assigned to ' + m.name); save();
      return r;
    },
    addFollowUpUpdate(id, text, promise) {
      const r = state.receivables.find((x) => x.id === id);
      if (!r || !r.follow || r.follow.status !== 'open') throw new Error('There is no open follow-up on this record.');
      if (!S.isAdmin() && r.follow.to !== state.me) throw new Error('This follow-up is assigned to someone else.');
      text = (text || '').trim(); if (!text) throw new Error('Write what happened.');
      r.follow.updates.push({ at: new Date().toISOString(), by: state.me, text, promise: promise || '' });
      log('Follow-up update on ' + r.doc); save();
    },
    completeFollowUp(id) {
      const r = state.receivables.find((x) => x.id === id);
      if (!r || !r.follow || r.follow.status !== 'open') throw new Error('There is no open follow-up on this record.');
      if (!S.isAdmin() && r.follow.to !== state.me) throw new Error('This follow-up is assigned to someone else.');
      r.follow.status = 'done'; r.follow.doneAt = new Date().toISOString();
      r.follow.updates.push({ at: r.follow.doneAt, by: state.me, text: 'Marked done' });
      log('Follow-up on ' + r.doc + ' marked done'); save();
    },
    clearFollowUp(id) {
      if (!S.isAdmin()) throw new Error('Only an admin can remove a follow-up.');
      const r = state.receivables.find((x) => x.id === id); if (!r) return;
      delete r.follow; log('Follow-up removed from ' + r.doc); save();
    },
    /* follow-ups assigned to me that I have not looked at yet (drives the "new follow-up" notice) */
    newFollowUps() {
      const seen = (state.seenFollow && state.seenFollow[state.me]) || [];
      return state.receivables.filter((r) => r.follow && r.follow.status === 'open' && r.follow.to === state.me && S.pendingOf('receivables', r) > 0 && !seen.includes(r.id + ':' + r.follow.at));
    },
    markFollowSeen() {
      state.seenFollow = state.seenFollow || {};
      const mine = state.seenFollow[state.me] = state.seenFollow[state.me] || [];
      const fresh = S.newFollowUps();
      if (!fresh.length) return;
      fresh.forEach((r) => mine.push(r.id + ':' + r.follow.at));
      save();
    },
    followUps() {
      return state.receivables.filter((r) => r.follow && r.follow.status === 'open' && S.pendingOf('receivables', r) > 0 && (S.isAdmin() || r.follow.to === state.me));
    },
    assign(kind, id, memberId) {
      if (!S.isAdmin()) throw new Error('Only an admin can assign records.');
      const r = state[kind].find((x) => x.id === id), m = state.team.find((t) => t.id === memberId);
      if (!r || !m) throw new Error('Record or person not found.');
      r.assignee = memberId; log('Assigned ' + r.doc + ' to ' + m.name); save();
    },
    saveSettings(d) {
      Object.assign(state.settings, { company: d.company || 'My Company', currency: d.currency || 'SAR', countryCode: String(d.countryCode || state.settings.countryCode || '966').replace(/D/g, '') || '966', invoicePrefix: d.invoicePrefix || 'INV-', billPrefix: d.billPrefix || 'BILL-' });
      save();
    },

    /* ---- company account on this phone ---- */
    setLocalPin(pin) { const a = state.live.account; if (!a) return; const salt = uid(); a.lock = { salt, hash: hashPin(pin, salt), len: String(pin).length }; saveQuiet(); },
    /* r = the server's log-in answer. keep: same person as before, so unsent work stays. carry: copy this phone's records into a new company. */
    beginAccount(r, pin, how) {
      const live = state.live, old = state;
      if (!how.keep) {
        state = defaults();
        state.live.serverUrl = live.serverUrl;
        if (how.carry) {
          ['contacts', 'receivables', 'payables', 'payments', 'expenses', 'categories'].forEach((k) => { state[k] = JSON.parse(JSON.stringify(old[k])); });
          const mine = (x) => (x ? r.user.id : x); /* the people on this phone had no accounts: their records become the admin's */
          state.receivables.concat(state.payables).forEach((x) => { x.assignee = mine(x.assignee); delete x.follow; });
          state.payments.concat(state.expenses).forEach((x) => { x.by = mine(x.by); });
        }
        state.team = [Object.assign({ account: true }, r.user)];
        state.settings.company = r.company.name;
      }
      state.me = r.user.id;
      state.live.account = { userId: r.user.id, orgId: r.company.id, mobile: r.user.mobile };
      S.setLocalPin(pin);
      session = r.user.id;
      return state.live;
    },
    /* forget the company and everything of it on this phone */
    leaveAccount() { const url = state.live.serverUrl; state = defaults(); state.live.serverUrl = url; session = null; saveQuiet(); },

    /* ---- backup ---- */
    exportAll: () => JSON.stringify(Object.assign({}, state, { live: undefined }), null, 2),
    importAll(json) {
      const data = JSON.parse(json);
      if (!data || !data.settings || !Array.isArray(data.contacts)) throw new Error('Not a LedgerFlow backup file.');
      state = Object.assign(defaults(), data); migrate(); session = null; save();
    },
    reset() { state = defaults(); session = null; save(); },

    /* Replaces everything with demo data so the app can be tried out. */
    loadSample() {
      state = defaults(); session = null;
      S.saveSettings({ company: 'Al Noor Trading', currency: 'SAR', invoicePrefix: 'INV-', billPrefix: 'BILL-' });
      S.setPin('admin', '1234');
      S.addMember('Ahmed Hassan', 'member', '1111', 'sales'); S.addMember('Fatima Zahra', 'member', '2222', 'sales');
      const ahmed = state.team[1].id, fatima = state.team[2].id;
      [['Riyadh Mart', '+966501234567'], ['Jeddah Electronics', '+966551112233'], ['Dammam Foods', '+966561234890']].forEach((c) => S.saveContact({ name: c[0], phone: c[1], type: 'client' }));
      [['Gulf Packaging', '+966509998877'], ['Najd Supplies', '+966531239900']].forEach((c) => S.saveContact({ name: c[0], phone: c[1], type: 'supplier' }));
      const id = (n) => state.contacts.find((c) => c.name === n).id;
      const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
      const R = (n, total, date, due, assignee) => S.addRecord('receivables', { contactId: id(n), total, date: d(date), due: d(due), assignee });
      const P = (n, total, date, due, assignee) => S.addRecord('payables', { contactId: id(n), total, date: d(date), due: d(due), assignee });
      const r = [
        R('Riyadh Mart', 15000, -45, -30, ahmed), R('Jeddah Electronics', 8200, -10, 10, fatima), R('Dammam Foods', 23500.5, -70, -65, ahmed), R('Riyadh Mart', 4300, -2, 28, 'admin'),
        R('Riyadh Mart', 12750, -15, 15, ahmed), R('Jeddah Electronics', 6400.75, -35, -5, fatima), R('Dammam Foods', 18900, -8, 22, 'admin'), R('Jeddah Electronics', 3100, -95, -80, ahmed), R('Dammam Foods', 9650, -1, 29, fatima)
      ];
      const p = [P('Gulf Packaging', 9800, -20, -5, 'admin'), P('Najd Supplies', 5600, -3, 27, fatima), P('Gulf Packaging', 14250, -12, 18, 'admin'), P('Najd Supplies', 7380.25, -50, -20, fatima), P('Gulf Packaging', 2900, -4, 26, ahmed)];
      [[0, 5000, 'Bank transfer', -20], [1, 8200, 'Cash', -4], [2, 3500.5, 'Cheque', -30], [4, 4000, 'Bank transfer', -10], [4, 3000, 'Cash', -3], [5, 6400.75, 'Cheque', -2], [6, 5000, 'Mobile wallet', -1], [7, 1000, 'Cash', -60]]
        .forEach((x) => S.addPayment('receivables', r[x[0]].id, { amount: x[1], method: x[2], date: d(x[3]) }));
      [[0, 4000, 'Bank transfer', -8], [2, 6000, 'Bank transfer', -5], [3, 7380.25, 'Cheque', -1]]
        .forEach((x) => S.addPayment('payables', p[x[0]].id, { amount: x[1], method: x[2], date: d(x[3]) }));
      [['Fuel', 180, 'admin', 'Delivery van'], ['Office', 420, 'admin', 'Printer paper and toner'], ['Food', 95, ahmed, 'Client lunch'], ['Travel', 650, ahmed, 'Taxi to Dammam'], ['Utilities', 1200, 'admin', 'Electricity bill'], ['Fuel', 160, fatima, 'Site visit']]
        .forEach((e) => { state.me = e[2]; S.addExpense({ amount: e[1], category: e[0], note: e[3] }); });
      state.me = 'admin';
      state.expenses.find((e) => e.by === ahmed && e.category === 'Food').status = 'approved';
      save();
    },
  };

  S.lockedServer = LOCKED_SERVER; S.isDevServer = IS_DEV;
  window.S = S;
})();
