/* LedgerFlow data layer: local-first store + all money rules. */
(function () {
  const KEY = 'ledgerflow.v1';
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  const today = () => new Date().toISOString().slice(0, 10);
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  function defaults() {
    return {
      settings: { company: 'My Company', currency: 'SAR', invoicePrefix: 'INV-', billPrefix: 'BILL-', nextInv: 1, nextBill: 1 },
      team: [{ id: 'admin', name: 'Admin', role: 'admin' }],
      me: 'admin',
      contacts: [], receivables: [], payables: [], payments: [], expenses: [],
      categories: ['Travel', 'Food', 'Office', 'Utilities', 'Fuel', 'Other'],
      profiles: [], batches: [], activity: [],
      live: { serverUrl: '', devices: [] }
    };
  }

  let state;
  try { state = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}'));
    if (state.settings && state.settings.currency === 'Rs') state.settings.currency = 'SAR'; }
  catch (e) { state = defaults(); }

  function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
  function log(text) { state.activity.unshift({ id: uid(), at: new Date().toISOString(), by: state.me, text }); state.activity = state.activity.slice(0, 200); }

  const S = {
    get state() { return state; },
    uid, today, round2, save,
    isAdmin: () => (S.user() || {}).role === 'admin',
    user: () => state.team.find((t) => t.id === state.me) || state.team[0],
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
      const name = (data.name || '').trim();
      if (!name) throw new Error('Name is required.');
      if (data.id) {
        const c = S.contact(data.id);
        Object.assign(c, { name, phone: data.phone || '', email: data.email || '', type: data.type || c.type, note: data.note || '' });
        log('Updated contact ' + name);
      } else {
        state.contacts.push({ id: uid(), name, phone: data.phone || '', email: data.email || '', type: data.type || 'client', note: data.note || '', extId: data.extId || '' });
        log('Added contact ' + name);
      }
      save();
    },

    /* ---- receivables / payables (kind = 'receivables' | 'payables') ---- */
    addRecord(kind, d) {
      const total = round2(d.total);
      if (!d.contactId) throw new Error('Choose a contact.');
      if (!(total > 0)) throw new Error('Total must be greater than zero.');
      const isR = kind === 'receivables';
      const st = state.settings;
      const doc = (d.doc || '').trim() || (isR ? st.invoicePrefix + String(st.nextInv++).padStart(4, '0') : st.billPrefix + String(st.nextBill++).padStart(4, '0'));
      const rec = { id: uid(), doc, contactId: d.contactId, total, date: d.date || today(), due: d.due || d.date || today(), note: d.note || '', assignee: d.assignee || 'admin', extId: d.extId || '' };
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
      return S.isAdmin() ? list : list.filter((r) => r.assignee === state.me);
    },

    /* ---- payments: append-only ---- */
    addPayment(kind, recordId, d) {
      const rec = state[kind].find((r) => r.id === recordId);
      if (!rec) throw new Error('Record not found.');
      const amount = round2(d.amount);
      if (!(amount > 0)) throw new Error('Amount must be greater than zero.');
      const pend = S.pendingOf(kind, rec);
      if (amount > pend) throw new Error('Amount is more than the pending balance (' + S.moneyText(pend) + ').');
      const p = { id: uid(), kind, recordId, contactId: rec.contactId, amount, date: d.date || today(), method: d.method || 'Cash', note: d.note || '', no: 'RCPT-' + String(state.payments.length + 1).padStart(5, '0'), by: state.me };
      state.payments.push(p);
      log('Payment ' + p.no + ' ' + S.moneyText(amount) + ' against ' + rec.doc);
      save();
      return p;
    },

    /* ---- expenses ---- */
    addExpense(d) {
      const amount = round2(d.amount);
      if (!(amount > 0)) throw new Error('Amount must be greater than zero.');
      const e = { id: uid(), amount, category: d.category || 'Other', date: d.date || today(), note: d.note || '', by: state.me, status: S.isAdmin() ? 'approved' : 'pending' };
      state.expenses.push(e);
      log('Expense ' + S.moneyText(amount) + ' (' + e.category + ')');
      save();
      return e;
    },
    setExpenseStatus(id, status) {
      if (!S.isAdmin()) throw new Error('Only an admin can approve expenses.');
      const e = state.expenses.find((x) => x.id === id);
      if (e) { e.status = status; log('Expense ' + status); save(); }
    },
    visibleExpenses() {
      return S.isAdmin() ? state.expenses : state.expenses.filter((e) => e.by === state.me);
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
        const k = field === 'by' ? (state.team.find((t) => t.id === e.by) || { name: e.by }).name : e.category;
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

    /* ---- team / settings ---- */
    addMember(name, role) {
      name = (name || '').trim();
      if (!name) throw new Error('Name is required.');
      state.team.push({ id: uid(), name, role: role === 'admin' ? 'admin' : 'member' });
      log('Added team member ' + name); save();
    },
    switchUser(id) { state.me = id; save(); },
    saveSettings(d) {
      Object.assign(state.settings, { company: d.company || 'My Company', currency: d.currency || 'SAR', invoicePrefix: d.invoicePrefix || 'INV-', billPrefix: d.billPrefix || 'BILL-' });
      save();
    },

    /* ---- backup ---- */
    exportAll: () => JSON.stringify(state, null, 2),
    importAll(json) {
      const data = JSON.parse(json);
      if (!data || !data.settings || !Array.isArray(data.contacts)) throw new Error('Not a LedgerFlow backup file.');
      state = Object.assign(defaults(), data); save();
    },
    reset() { state = defaults(); save(); }
  };

  window.S = S;
})();
