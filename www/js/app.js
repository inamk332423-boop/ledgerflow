/* LedgerFlow UI */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => S.money(n);
  const st = () => S.state;
  const KINDS = { receivables: { title: 'Receivables', one: 'Receivable', who: 'Client', type: 'client' }, payables: { title: 'Payables', one: 'Payable', who: 'Supplier', type: 'supplier' } };

  /* ---------- helpers ---------- */
  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 2800);
  }
  function modal(html) { $('#modal-body').innerHTML = '<button class="mback noprint" data-act="close" aria-label="Back"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg> Back</button>' + html; $('#modal').classList.add('open'); }
  function closeModal() { $('#modal').classList.remove('open'); $('#modal-body').innerHTML = ''; }
  const chip = (s) => '<span class="chip ' + s + '">' + s + '</span>';
  const opts = (list, sel) => list.map((o) => '<option value="' + esc(o.v) + '"' + (o.v === sel ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('');
  const contactOpts = (type, sel) => opts([{ v: '', t: 'Select…' }].concat(st().contacts.filter((c) => !type || c.type === type).map((c) => ({ v: c.id, t: c.name }))), sel);
  const memberOpts = (sel) => opts(st().team.map((m) => ({ v: m.id, t: m.name })), sel);
  const fd = (form) => Object.fromEntries(new FormData(form).entries());
  function blobToBase64(blob) {
    return new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = fail; r.readAsDataURL(blob); });
  }
  /* In the browser this downloads the file; in the Android app it opens the share sheet so the file can be saved or sent. */
  async function saveFile(name, blob) {
    const cap = window.Capacitor, P = cap && cap.Plugins;
    try {
      if (cap && cap.isNativePlatform && cap.isNativePlatform() && P && P.Filesystem && P.Share) {
        const f = await P.Filesystem.writeFile({ path: name, data: await blobToBase64(blob), directory: 'CACHE' });
        await P.Share.share({ title: name, url: f.uri, dialogTitle: 'Save or share ' + name });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }
    } catch (e) {
      if (!/cancel/i.test(String((e && e.message) || e))) toast('Could not save the file: ' + ((e && e.message) || e), true);
    }
  }
  function download(name, data, type) {
    saveFile(name, data instanceof Blob ? data : new Blob([data], { type: type || 'text/plain' }));
  }
  function guard(fn) { const bad = (e) => toast(e.message || String(e), true); try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(bad); } catch (e) { bad(e); } }
  function bars(obj, fmt) {
    const keys = Object.keys(obj); const max = Math.max(1, ...keys.map((k) => obj[k]));
    if (!keys.length) return '<p class="muted">No data yet.</p>';
    return keys.map((k) => '<div class="bar"><span>' + esc(k) + '</span><div class="track"><i style="width:' + Math.round((obj[k] / max) * 100) + '%"></i></div><b>' + (fmt ? fmt(obj[k]) : money(obj[k])) + '</b></div>').join('');
  }

  /* ---------- views ---------- */
  const views = {};

  views.home = () => {
    if (!S.can('view_dashboard')) return homeLite();
    const t = S.totals();
    return `
      <div class="grid4">
        <div class="card stat tap" data-act="go" data-to="receivables"><small>Total receivable</small><b class="pos">${money(t.receivable)}</b></div>
        <div class="card stat tap" data-act="go" data-to="payables"><small>Total payable</small><b class="neg">${money(t.payable)}</b></div>
        <div class="card stat tap" data-act="net"><small>Net position</small><b class="${t.net >= 0 ? 'pos' : 'neg'}">${money(t.net)}</b></div>
        <div class="card stat tap" data-act="go" data-to="expenses"><small>Expenses this month</small><b>${money(t.expenses)}</b></div>
      </div>
      ${payCard('receivables')}
      ${payCard('payables')}
      ${fuCard()}
      ${!st().contacts.length ? '<div class="card tip"><b>Start here:</b> add a contact, then create a receivable or payable. Tap <b>More → Sync Center</b> to import from Excel/CSV.</div>' : ''}`;
  };

  /* ---------- voice search and "Remind all" ---------- */
  function micBtn() { return Voice.supported() ? '<button class="btn ghost mic" type="button" data-act="voice" aria-label="Search by voice" title="Search by voice"><span>🎤</span></button>' : ''; }
  const RQ = 'lf_remind_q';
  function remindState() { let r; try { r = JSON.parse(localStorage.getItem(RQ) || 'null'); } catch (e) { r = null; } if (!r || r.day !== S.today()) r = { day: S.today(), done: [], open: false, mode: 'all' }; return r; }
  function remindSave(r) { try { localStorage.setItem(RQ, JSON.stringify(r)); } catch (e) { /* storage full or blocked */ } }
  /* pending receivables grouped by client; mode 'overdue' keeps only late ones */
  function remindGroups(mode) {
    const by = new Map();
    S.visible('receivables').forEach((r) => {
      const pend = S.pendingOf('receivables', r); if (!(pend > 0)) return;
      if (mode === 'overdue' && S.statusOf('receivables', r) !== 'overdue') return;
      const g = by.get(r.contactId) || { id: r.contactId, total: 0, docs: [] }; g.total = S.round2(g.total + pend); g.docs.push(r.doc); by.set(r.contactId, g);
    });
    return [...by.values()].map((g) => { const c = S.contact(g.id) || {}; return Object.assign(g, { name: c.name || '?', phone: c.phone || '', num: c.phone ? Scan.waNumber(c.phone, st().settings.countryCode) : '' }); }).sort((a, b) => b.total - a.total);
  }
  function remindAllBar() {
    const n = remindGroups('all').length; if (!n) return '';
    return '<div class="remindbar"><button class="btn wide" data-act="remind-all"><span>📣</span> Remind all on WhatsApp (' + n + ')</button></div>';
  }
  function remindAllModal() {
    const r = remindState(), g = remindGroups(r.mode), ok = g.filter((x) => x.num), bad = g.filter((x) => !x.num), left = ok.filter((x) => !r.done.includes(x.id));
    const sum = S.round2(ok.reduce((a, x) => a + x.total, 0));
    modal(`<h3>Remind all on WhatsApp</h3>
      <div class="btnrow"><button class="btn ${r.mode === 'all' ? '' : 'ghost'} sm" data-act="remind-mode" data-m="all">Everyone who owes</button><button class="btn ${r.mode === 'overdue' ? '' : 'ghost'} sm" data-act="remind-mode" data-m="overdue">Overdue only</button></div>
      <p class="muted">WhatsApp does not allow an app to send many messages by itself. Tap <b>Send</b> for each client: WhatsApp opens with the message ready, press its send button, then come back here for the next one.</p>
      ${ok.length ? '<p><b>' + ok.length + '</b> clients · <b>' + money(sum) + '</b> · ' + (left.length ? '<b>' + left.length + '</b> left' : 'all done ✅') + '</p>' : '<p class="muted">Nobody to remind.</p>'}
      ${left.length ? '<button class="btn wide" data-act="remind-next">Start: ' + esc(left[0].name) + ' →</button>' : ''}
      ${ok.map((x) => '<div class="row"><div><b>' + esc(x.name) + '</b><small>' + esc(x.docs.slice(0, 3).join(', ')) + (x.docs.length > 3 ? ' …' : '') + '</small></div><div class="right"><b>' + money(x.total) + '</b>' + (r.done.includes(x.id) ? '<small>✅ opened</small>' : '<button class="btn sm" data-act="remind-one" data-id="' + x.id + '">Send</button>') + '</div></div>').join('')}
      ${bad.length ? '<h4>No valid WhatsApp number (' + bad.length + ')</h4>' + bad.map((x) => '<div class="row"><div><b>' + esc(x.name) + '</b><small>' + (x.phone ? esc(x.phone) : 'no number') + '</small></div><div class="right"><b>' + money(x.total) + '</b>' + (S.can('add_contacts') ? '<button class="btn ghost sm" data-act="edit-contact" data-id="' + x.id + '">Add number</button>' : '') + '</div></div>').join('') : ''}
      <div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>`);
  }
  function remindOne(id) {
    const g = remindGroups(remindState().mode).find((x) => x.id === id); if (!g || !g.num) return;
    const docs = g.docs.slice(0, 5).join(', ') + (g.docs.length > 5 ? ' …' : '');
    const msg = I18n.t(`Hello ${g.name}, this is a friendly reminder from ${st().settings.company}: ${S.moneyText(g.total)} is pending on ${docs}. Thank you.`);
    const r = remindState(); if (!r.done.includes(id)) r.done.push(id); r.open = true; remindSave(r);
    openWhatsApp(g.num, msg);
  }
  function remindBack() { const r = remindState(); if (!r.open) return; r.open = false; remindSave(r); if (S.signedIn() && !lockOpen()) remindAllModal(); }

  function recordList(kind) {
    const K = KINDS[kind]; const q = views._q || '';
    const all = S.visible(kind).filter((r) => !q || Voice.matches(r.doc + ' ' + S.contactName(r.contactId) + ' ' + ((S.contact(r.contactId) || {}).phone || ''), q));
    const hide = kind === 'receivables' && !views._paid;
    const paidN = kind === 'receivables' ? all.filter((r) => S.pendingOf(kind, r) <= 0).length : 0;
    const list = (hide ? all.filter((r) => S.pendingOf(kind, r) > 0) : all).slice().reverse();
    return `
      <div class="toolbar"><input id="search" placeholder="Search ${K.title.toLowerCase()}…" value="${esc(views._q || '')}">${micBtn()}${S.can('create_records') ? '<button class="btn" data-act="new-record" data-kind="' + kind + '">+ New</button>' : ''}</div>
      ${kind === 'receivables' ? remindAllBar() : ''}
      ${paidN ? '<div class="paidtoggle"><button class="linkbtn" data-act="toggle-paid">' + (views._paid ? 'Hide paid' : 'Show paid (' + paidN + ')') + '</button></div>' : ''}
      ${list.length ? list.map((r) => { const s = S.statusOf(kind, r); return `
        <div class="card row tap rowline" data-act="open-record" data-kind="${kind}" data-id="${r.id}">
          <b class="nm">${esc(S.contactName(r.contactId))}${kind === 'receivables' && r.follow && r.follow.status === 'open' ? ' <small class="fu-tag">→ ' + esc(nameOf(r.follow.to)) + '</small>' : ''}</b>
          <b class="amt">${money(S.pendingOf(kind, r))}</b>
          ${chip(s)}
          ${kind === 'receivables' && S.pendingOf(kind, r) > 0 ? '<button class="wa" data-act="remind" data-id="' + r.id + '" aria-label="WhatsApp reminder to ' + esc(S.contactName(r.contactId)) + '" title="WhatsApp reminder"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21"/><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"/></svg></button>' : ''}
        </div>`; }).join('') : `<div class="card"><p class="muted">${hide ? 'Nothing outstanding in ' + K.title.toLowerCase() + '.' : 'No ' + K.title.toLowerCase() + ' yet.'}${S.can('create_records') ? ' Tap <b>+ New</b>.' : ''}</p></div>`}`;
  }
  views.receivables = () => recordList('receivables');
  views.payables = () => recordList('payables');

  views.expenses = () => {
    const list = S.visibleExpenses().slice().reverse();
    return `
      <div class="toolbar"><span class="muted">${S.can('approve_expenses') ? 'All team expenses' : 'Your expenses'}</span><button class="btn" data-act="new-expense">+ Add expense</button></div>
      ${list.length ? expenseButtons() : ''}
      ${list.length ? list.map((e) => `
        <div class="card row${e.invoice ? ' tap' : ''}"${e.invoice ? ' data-act="view-invoice" data-id="' + e.id + '"' : ''}>
          <div><b>${esc(e.category)}</b><small>${e.no ? esc(e.no) + ' · ' : ''}${esc(e.date)} · ${esc(S.personName(e.by))}${e.note ? ' · ' + esc(e.note) : ''} · ${e.invoice ? 'invoice attached' : 'no invoice'}</small></div>
          <div class="right"><b>${money(e.amount)}</b>${chip(e.status)}
            ${S.can('approve_expenses') && e.status === 'pending' ? `<div class="mini"><button class="btn sm" data-act="exp-status" data-id="${e.id}" data-s="approved">Approve</button><button class="btn sm ghost" data-act="exp-status" data-id="${e.id}" data-s="rejected">Reject</button></div>` : ''}
          </div>
        </div>`).join('') : '<div class="card"><p class="muted">No expenses yet.</p></div>'}`;
  };

  views.contacts = () => {
    const q = views._q || '';
    const list = st().contacts.filter((c) => !q || Voice.matches(c.name + ' ' + (c.phone || ''), q));
    return `
      <div class="toolbar"><input id="search" placeholder="Search contacts…" value="${esc(views._q || '')}">${micBtn()}${S.can('add_contacts') ? '<button class="btn" data-act="new-contact">+ New</button>' : ''}</div>
      ${list.length ? list.map((c) => { const bal = contactBalance(c.id); return `
        <div class="card row tap" data-act="open-contact" data-id="${c.id}">
          <div><b>${esc(c.name)}</b><small>${esc(c.type)}${c.phone ? ' · ' + esc(c.phone) : ''}</small></div>
          <div class="right"><b class="${bal.net >= 0 ? 'pos' : 'neg'}">${money(Math.abs(bal.net))}</b><small>${bal.net >= 0 ? 'they owe us' : 'we owe them'}</small></div>
        </div>`; }).join('') : '<div class="card"><p class="muted">No contacts yet.</p></div>'}`;
  };
  function contactBalance(id) {
    const r = st().receivables.filter((x) => x.contactId === id).reduce((a, x) => a + Math.max(0, S.pendingOf('receivables', x)), 0);
    const p = st().payables.filter((x) => x.contactId === id).reduce((a, x) => a + Math.max(0, S.pendingOf('payables', x)), 0);
    return { rec: r, pay: p, net: S.round2(r - p) };
  }

  /* ---------- payments received / payments made: kept apart ---------- */
  const PAY = {
    receivables: { title: 'Payments received', sign: '+', cls: 'pos', empty: 'No payments received yet.' },
    payables: { title: 'Payments made', sign: '−', cls: 'neg', empty: 'No payments made yet.' }
  };
  function paymentsOf(kind) {
    const ids = new Set(S.visible(kind).map((r) => r.id));
    return st().payments.filter((p) => p.kind === kind && ids.has(p.recordId)).slice().sort((x, y) => y.date.localeCompare(x.date) || y.no.localeCompare(x.no));
  }
  function payRow(kind, p) {
    const P = PAY[kind];
    return '<div class="row tap" data-act="open-contact" data-id="' + p.contactId + '"><div><b>' + esc(S.contactName(p.contactId)) + '</b><small>' + esc(p.no) + ' · ' + esc(p.date) + ' · ' + esc(p.method) + (p.slip ? ' · slip' : '') + '</small></div><b class="' + P.cls + '">' + P.sign + money(p.amount) + '</b></div>';
  }
  function payCard(kind) {
    const P = PAY[kind], list = paymentsOf(kind);
    const total = S.round2(list.reduce((s, p) => s + p.amount, 0));
    return '<div class="card"><div class="cardhead"><h3>' + P.title + '</h3>' + (list.length ? '<b class="' + P.cls + '">' + money(total) + '</b>' : '') + '</div>' +
      (list.length ? list.slice(0, 5).map((p) => payRow(kind, p)).join('') + (list.length ? '<div class="btnrow"><button class="btn ghost sm" data-act="pay-all" data-kind="' + kind + '">View all ' + list.length + '</button></div>' : '') : '<p class="muted">' + P.empty + '</p>') + '</div>';
  }
  function payAll(kind) {
    const P = PAY[kind], list = paymentsOf(kind);
    const total = S.round2(list.reduce((s, p) => s + p.amount, 0));
    modal('<h3>' + P.title + '</h3><p class="muted">' + list.length + ' payment' + (list.length === 1 ? '' : 's') + ' · total <b class="' + P.cls + '">' + money(total) + '</b></p>' + list.map((p) => payRow(kind, p)).join('') + '<div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>');
  }

  /* ---------- reports: receivables, payables and expenses are separate ---------- */
  function recordStats(kind) {
    const recs = S.visible(kind);
    const ids = new Set(recs.map((r) => r.id));
    const pays = st().payments.filter((p) => p.kind === kind && ids.has(p.recordId));
    const billed = S.round2(recs.reduce((s, r) => s + r.total, 0));
    const settled = S.round2(pays.reduce((s, p) => s + p.amount, 0));
    const pending = S.round2(recs.reduce((s, r) => s + Math.max(0, S.pendingOf(kind, r)), 0));
    const overdueRecs = recs.filter((r) => S.statusOf(kind, r) === 'overdue' || (S.pendingOf(kind, r) > 0 && r.due < S.today()));
    const overdue = S.round2(overdueRecs.reduce((s, r) => s + S.pendingOf(kind, r), 0));
    const status = { open: 0, partial: 0, overdue: 0, paid: 0 };
    recs.forEach((r) => { status[S.statusOf(kind, r)]++; });
    const byContact = {};
    recs.forEach((r) => {
      const c = (byContact[r.contactId] = byContact[r.contactId] || { name: S.contactName(r.contactId), billed: 0, settled: 0, pending: 0, n: 0 });
      c.billed += r.total; c.settled += S.paidOf(kind, r.id); c.pending += Math.max(0, S.pendingOf(kind, r)); c.n++;
    });
    const contacts = Object.values(byContact).sort((x, y) => y.pending - x.pending);
    const months = [];
    const d0 = new Date(); d0.setDate(1);
    for (let i = 5; i >= 0; i--) {
      const m = new Date(d0.getFullYear(), d0.getMonth() - i, 1);
      const key = m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0');
      months.push({ key, billed: S.round2(recs.filter((r) => r.date.startsWith(key)).reduce((s, r) => s + r.total, 0)), settled: S.round2(pays.filter((p) => p.date.startsWith(key)).reduce((s, p) => s + p.amount, 0)) });
    }
    return { recs, pays, billed, settled, pending, overdue, overdueRecs, status, contacts, months };
  }

  function recordReport(kind) {
    const isR = kind === 'receivables';
    const x = recordStats(kind);
    const L = isR ? { billed: 'Invoiced', settled: 'Collected', who: 'client', pend: 'To collect', pays: 'Payments received', over: 'Overdue invoices' } : { billed: 'Billed to us', settled: 'Paid out', who: 'supplier', pend: 'To pay', pays: 'Payments made', over: 'Overdue bills' };
    const max = Math.max(1, ...x.months.map((m) => Math.max(m.billed, m.settled)));
    const posCls = isR ? 'pos' : 'neg';
    const settledLc = L.settled.toLowerCase();
    const rate = x.billed ? Math.round((x.settled / x.billed) * 100) : 0;
    return `
      <div class="grid4">
        <div class="card stat"><small>${L.billed}</small><b>${money(x.billed)}</b></div>
        <div class="card stat"><small>${L.settled}</small><b class="pos">${money(x.settled)}</b></div>
        <div class="card stat"><small>${L.pend}</small><b class="${isR ? 'pos' : 'neg'}">${money(x.pending)}</b></div>
        <div class="card stat"><small>Overdue</small><b class="neg">${money(x.overdue)}</b></div>
      </div>
      <div class="card"><h3>${isR ? 'Collection' : 'Payment'} progress · ${rate}%</h3><div class="track big"><i style="width:${rate}%"></i></div>
        <p class="muted">${x.recs.length} ${isR ? 'invoices' : 'bills'} · ${x.pays.length} ${L.pays.toLowerCase()}</p></div>
      <div class="card"><h3>${isR ? 'Receivable' : 'Payable'} aging</h3>${bars(S.aging(kind))}</div>
      <div class="card"><h3>By status</h3>${['open', 'partial', 'overdue', 'paid'].map((s) => '<div class="row"><span>' + chip(s) + '</span><b>' + x.status[s] + '</b></div>').join('')}</div>
      <div class="card"><h3>By ${L.who}</h3>${(isR ? x.contacts.filter((c) => c.pending > 0) : x.contacts).length ? (isR ? x.contacts.filter((c) => c.pending > 0) : x.contacts).map((c) => '<div class="row"><div><b>' + esc(c.name) + '</b><small>' + c.n + ' · ' + settledLc + ' ' + money(c.settled) + ' of ' + money(c.billed) + '</small></div><b class="' + (c.pending > 0 ? posCls : 'muted') + '">' + money(c.pending) + '</b></div>').join('') : '<p class="muted">No data yet.</p>'}</div>
      <div class="card"><h3>${L.over}</h3>${x.overdueRecs.length ? x.overdueRecs.slice().sort((p, q) => p.due.localeCompare(q.due)).map((r) => '<div class="row tap" data-act="open-record" data-kind="' + kind + '" data-id="' + r.id + '"><div><b>' + esc(S.contactName(r.contactId)) + '</b><small>' + esc(r.doc) + ' · due ' + esc(r.due) + '</small></div><b class="neg">' + money(S.pendingOf(kind, r)) + '</b></div>').join('') : '<p class="muted">Nothing overdue.</p>'}</div>
      <div class="card"><h3>Last 6 months</h3>
        <div class="trend">${x.months.map((m) => '<div class="col"><div class="stack"><i class="y" style="height:' + Math.round((m.billed / max) * 100) + '%" title="' + L.billed + '"></i><i class="g" style="height:' + Math.round((m.settled / max) * 100) + '%" title="' + L.settled + '"></i></div><small>' + m.key.slice(5) + '</small></div>').join('')}</div>
        <p class="legend"><span class="dot y"></span>${L.billed} <span class="dot g"></span>${L.settled}</p></div>
      <div class="card"><h3>${L.pays}</h3>${x.pays.length ? x.pays.slice().sort((p, q) => q.date.localeCompare(p.date)).slice(0, 10).map((p) => '<div class="row tap" data-act="open-contact" data-id="' + p.contactId + '"><div><b>' + esc(S.contactName(p.contactId)) + '</b><small>' + esc(p.no) + ' · ' + esc(p.date) + ' · ' + esc(p.method) + '</small></div><b class="' + posCls + '">' + money(p.amount) + '</b></div>').join('') : '<p class="muted">No payments yet.</p>'}</div>
      ${S.can('export') ? `<div class="btnrow"><button class="btn ghost" data-act="rep-csv" data-kind="${kind}">Download ${isR ? 'receivables' : 'payables'} report (CSV)</button><button class="btn ghost" data-act="rep-pdf" data-kind="${kind}">PDF</button><button class="btn ghost" data-act="rep-xlsx" data-kind="${kind}">Excel (.xlsx)</button></div>` : ''}`;
  }

  function expenseReport() {
    const list = S.visibleExpenses();
    const live = list.filter((e) => e.status !== 'rejected');
    const total = S.round2(live.reduce((s, e) => s + e.amount, 0));
    const pending = S.round2(list.filter((e) => e.status === 'pending').reduce((s, e) => s + e.amount, 0));
    const tr = S.monthlyTrend(6); const max = Math.max(1, ...tr.map((m) => m.expenses));
    return `
      <div class="grid4">
        <div class="card stat"><small>Total expenses</small><b>${money(total)}</b></div>
        <div class="card stat"><small>This month</small><b>${money(S.totals().expenses)}</b></div>
        <div class="card stat"><small>Waiting approval</small><b>${money(pending)}</b></div>
        <div class="card stat"><small>Entries</small><b>${list.length}</b></div>
      </div>
      ${expenseButtons()}
      <div class="card"><h3>By category</h3>${bars(S.expenseBy('category'))}</div>
      ${S.can('approve_expenses') ? '<div class="card"><h3>By member</h3>' + bars(S.expenseBy('by')) + '</div>' : ''}
      <div class="card"><h3>Last 6 months</h3><div class="trend">${tr.map((m) => '<div class="col"><div class="stack"><i class="y" style="height:' + Math.round((m.expenses / max) * 100) + '%"></i></div><small>' + m.key.slice(5) + '</small></div>').join('')}</div></div>`;
  }

  views.reports = () => {
    const tab = views._rep || 'receivables';
    const T = [['receivables', 'Receivables'], ['payables', 'Payables'], ['expenses', 'Expenses']];
    return '<div class="seg">' + T.map((t) => '<button class="' + (tab === t[0] ? 'on' : '') + '" data-act="rep-tab" data-tab="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>' +
      (tab === 'expenses' ? expenseReport() : recordReport(tab));
  };

  function reportCSV(kind) {
    const q = (v) => { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = [['Document', 'Contact', 'Date', 'Due', 'Total', 'Paid', 'Pending', 'Status']];
    S.visible(kind).forEach((r) => rows.push([r.doc, S.contactName(r.contactId), r.date, r.due, r.total, S.paidOf(kind, r.id), S.pendingOf(kind, r), S.statusOf(kind, r)]));
    return '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
  }

  /* ---------- Excel downloads (.xlsx) ---------- */
  /* sheet names, headings and labels in the language of the app (names of clients and suppliers are left as written) */
  const xlsxIn = (sheets) => Xlsx.workbook(sheets.map((sh) => ({ name: I18n.t(sh.name).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31), rows: sh.rows.map((row, i) => row.map((c) => (typeof c === 'string' && (i === 0 || c.length < 24) ? I18n.t(c) : c))) })));
  function sheetOf(kind) {
    const rows = [['Document', 'Contact', 'Date', 'Due', 'Total', 'Paid', 'Pending', 'Status']];
    S.visible(kind).forEach((r) => rows.push([r.doc, S.contactName(r.contactId), r.date, r.due, r.total, S.paidOf(kind, r.id), S.pendingOf(kind, r), S.statusOf(kind, r)]));
    return rows;
  }

  /* the expenses of this person (all of them for an admin) as table rows; the last row holds the total */
  function expenseRows(withTotal) {
    const rows = [['Expense no.', 'Date', 'Category', 'Amount', 'Status', 'Note', 'Receipt no.', 'Entered by', 'Invoice']];
    const list = S.visibleExpenses().slice().sort((a, b) => a.date.localeCompare(b.date));
    list.forEach((e) => rows.push([e.no || '', e.date, e.category, e.amount, e.status, e.note || '', e.ref || '', nameOf(e.by), e.invoice ? 'Yes' : 'No']));
    if (withTotal) rows.push(['Total', '', '', S.round2(list.filter((e) => e.status !== 'rejected').reduce((a, e) => a + e.amount, 0)), '', '', '', '', '']);
    return rows;
  }
  function expenseButtons() {
    if (!S.can('export')) return '';
    return '<div class="btnrow"><button class="btn ghost" data-act="exp-xlsx">Excel (.xlsx)</button><button class="btn ghost" data-act="exp-pdf">PDF</button><button class="btn ghost" data-act="att-zip">All invoices (ZIP)</button></div>';
  }
  /* receivables / payables report as a PDF: every record with paid and pending, and a total row */
  async function recordPdf(kind) {
    const rows = sheetOf(kind).map((r, i) => (i === 0 ? r.map((c) => I18n.t(c)) : r.map((c, j) => (typeof c === 'number' ? S.moneyText(c).replace(/^\S+\s/, '') : (j === 7 ? I18n.t(String(c)) : String(c))))));
    const head = rows.shift(), list = S.visible(kind), sum = (f) => S.moneyText(S.round2(list.reduce((a, r) => a + f(r), 0))).replace(/^\S+\s/, '');
    rows.push([I18n.t('Total'), '', '', '', sum((r) => r.total), sum((r) => S.paidOf(kind, r.id)), sum((r) => S.pendingOf(kind, r)), '']);
    return Attach.tablePdf(head, rows, { title: I18n.t(kind === 'receivables' ? 'Receivables' : 'Payables') + ' · ' + st().settings.company, sub: S.today() + ' · ' + st().settings.currency, rtl: I18n.dir === 'rtl', num: [4, 5, 6], totalRow: true, footer: 'LedgerFlow' });
  }
  async function expensePdf() {
    const rows = expenseRows(true).map((r, i) => (i === 0 ? r.map((c) => I18n.t(c)) : r.map((c, j) => (typeof c === 'number' ? S.moneyText(c).replace(/^\S+\s/, '') : I18n.t(String(c))))));
    const head = rows.shift();
    return Attach.tablePdf(head, rows, { title: I18n.t('Expenses') + ' · ' + st().settings.company, sub: S.today() + ' · ' + st().settings.currency, rtl: I18n.dir === 'rtl', num: [3], totalRow: true, footer: 'LedgerFlow' });
  }

  /* every attachment the signed-in person may see (invoices of expenses, files on receivables and payables, payment slips),
     in one .zip with an index.xlsx that lists them: easy to hand to an accountant or to upload to another system */
  function collectAttachments() {
    if (!S.can('export')) throw new Error('You do not have permission to export data.');
    const used = new Set(), items = [], pathOf = new Map();
    const clean = (t) => String(t == null ? '' : t).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
    const extOf = (name, mime) => { const m = /\.([A-Za-z0-9]{2,5})$/.exec(name || ''); if (m) return '.' + m[1].toLowerCase(); return ({ 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'text/plain': '.txt', 'text/csv': '.csv' })[mime] || ''; };
    const add = (folder, parts, url, name, meta, key) => {
      const b = dataUrlBlob(url); if (!b) return;
      const ext = extOf(name, b.type); let base = parts.map(clean).filter(Boolean).join('_') || 'file', file = folder + '/' + base + ext, n = 2;
      while (used.has(file.toLowerCase())) file = folder + '/' + base + '_' + n++ + ext;
      used.add(file.toLowerCase()); items.push({ file, blob: b, meta }); if (key) pathOf.set(key, file);
    };
    S.visibleExpenses().forEach((e) => e.invoice && add('Expenses', [e.date, e.no, e.category, nameOf(e.by)], e.invoice, e.invoiceName, ['Expense', e.date, e.no || '', e.category, e.amount, e.status, nameOf(e.by)], 'expenses:' + e.id));
    ['receivables', 'payables'].forEach((kind) => S.visible(kind).forEach((r) => {
      const who = S.contactName(r.contactId), lab = kind === 'receivables' ? 'Receivable' : 'Payable', dir = kind === 'receivables' ? 'Receivables' : 'Payables';
      if (r.attachment) add(dir, [r.date, r.doc, who], r.attachment, r.attachmentName, [lab, r.date, r.doc, who, r.total, S.statusOf(kind, r), r.by ? nameOf(r.by) : ''], kind + ':' + r.id);
      if (r.invoice) add(dir, [r.date, r.doc, who, 'invoice'], r.invoice, r.invoiceName, [lab, r.date, r.doc, who, r.total, S.statusOf(kind, r), r.by ? nameOf(r.by) : '']);
    }));
    const vis = { receivables: new Set(S.visible('receivables').map((r) => r.id)), payables: new Set(S.visible('payables').map((r) => r.id)) };
    st().payments.filter((p) => p.slip && vis[p.kind] && vis[p.kind].has(p.recordId)).forEach((p) => {
      add('Payment slips', [p.date, p.no, S.contactName(p.contactId)], p.slip, p.slipName, ['Payment slip', p.date, p.no, S.contactName(p.contactId), p.amount, p.kind === 'receivables' ? 'Received' : 'Paid', nameOf(p.by)], 'payments:' + p.id);
    });
    return { items, pathOf };
  }
  async function attachmentsZip(extra) {
    const { items } = collectAttachments();
    if (!items.length) throw new Error('No attachments to download yet.');
    const index = [['File', 'Type', 'Date', 'Number', 'Contact / category', 'Amount', 'Status', 'Entered by']].concat(items.map((x) => [x.file].concat(x.meta)));
    const files = [{ name: 'index.xlsx', data: new Uint8Array(await xlsxIn([{ name: 'Files', rows: index }]).arrayBuffer()) }];
    for (const x of items) files.push({ name: x.file, data: new Uint8Array(await x.blob.arrayBuffer()) });
    return { blob: Xlsx.zipFiles(files), count: items.length };
  }
  function excelAll() {
    if (!S.can('export')) throw new Error('You do not have permission to export data.');
    const ids = { receivables: new Set(S.visible('receivables').map((r) => r.id)), payables: new Set(S.visible('payables').map((r) => r.id)) };
    const pays = [['Receipt no.', 'Date', 'Type', 'Contact', 'Amount', 'Method', 'Bank reference', 'Note', 'Entered by']];
    st().payments.filter((p) => ids[p.kind] && ids[p.kind].has(p.recordId)).sort((a, b) => a.date.localeCompare(b.date)).forEach((p) => pays.push([p.no, p.date, p.kind === 'receivables' ? 'Received' : 'Paid', S.contactName(p.contactId), p.amount, p.method, p.ref || '', p.note || '', nameOf(p.by)]));
    const exps = expenseRows();
    const cons = [['Name', 'Type', 'Phone', 'Email']];
    st().contacts.forEach((c) => cons.push([c.name, c.type || '', c.phone || c.mobile || '', c.email || '']));
    return xlsxIn([{ name: 'Receivables', rows: sheetOf('receivables') }, { name: 'Payables', rows: sheetOf('payables') }, { name: 'Payments', rows: pays }, { name: 'Expenses', rows: exps }, { name: 'Contacts', rows: cons }]);
  }

  const IMP_LABEL = { receivables: 'Receivables', payables: 'Payables', payments: 'Payments', expenses: 'Expenses', contacts: 'Contacts' };
  views.sync = () => {
    const b = st().batches;
    const pl = S.isAccount() ? Live.plan() : null;
    if (S.isAccount() && !pl) Live.loadPlan().then((x) => { if (x && location.hash === '#sync') render(true); });
    const free = !!(pl && pl.plan.enabled && pl.plan.tier === 'free'); /* only the import is held back: exporting your own data is always free */
    return `
      ${free ? '<div class="card"><div class="cardhead"><h3>Import is a Premium feature</h3><span class="chip pending">Premium</span></div><p class="muted">Bringing in Excel, CSV and ZIP files automatically is part of Premium, together with unlimited employees and the office computer connection. Your own data can always be exported below.</p><p><b>' + (pl.plan.contact ? esc(I18n.t('To upgrade, contact: {0}').replace('{0}', pl.plan.contact)) : 'To upgrade, contact the LedgerFlow owner.') + '</b></p></div>' : `
      <div class="card"><h3>Bring in your Excel files</h3>
        <p class="muted">Choose your files exactly as they are: Excel, CSV, or a ZIP with sheets and scanned invoices together. LedgerFlow works out the columns by itself, whatever the program they came from. Nothing is changed until you press Import.</p>
        <input type="file" id="imp-file" multiple accept=".xlsx,.xlsm,.csv,.tsv,.txt,.zip,.pdf,image/*">
        <div id="imp-area"></div>
      </div>`}
      <div class="card"><h3>Export in your own format</h3>
        <p class="muted">The columns come out in the same order and with the same names as in the files you imported. Scanned invoices and slips are listed in an "Attachment file" column.</p>
        <div class="btnrow">${Importer.ENTITIES.map((k) => `<button class="btn ghost" data-act="export" data-e="${k}">${IMP_LABEL[k]}</button>`).join('')}</div>
        <div class="btnrow"><button class="btn" data-act="export-all">Everything (Excel)</button><button class="btn ghost" data-act="export-bundle">Everything + files (ZIP)</button></div>
      </div>
      <div class="card"><h3>Import history</h3>${b.length ? b.map((x) => `<div class="row"><div><b>${esc(I18n.t(IMP_LABEL[x.entity] || String(x.entity)))}</b><small>${new Date(x.at).toLocaleString()} · ${esc(x.file)}</small></div><small class="right">${x.counts.NEW} new · ${x.counts.UPDATE} upd · ${x.counts.SKIP} skip · ${x.counts.ERROR} err</small></div>`).join('') : '<p class="muted">No imports yet.</p>'}</div>`;
  };

  /* ---------- Live Sync: phones, the office computer and the shared server ---------- */
  const shorten = (v) => { const s = v === undefined ? '(empty)' : typeof v === 'string' ? v : JSON.stringify(v); return s.length > 40 ? s.slice(0, 40) + '…' : s; };
  const kindLabel = (d) => (d.kind === 'connector' ? 'Office computer' : d.role === 'admin' ? 'Admin phone' : 'Staff phone');
  function liveConnectCard() {
    const l = st().live;
    return '<div class="card"><h3>Connect to your server</h3><p class="muted">Live Sync keeps every phone and your office computer on the same data. Ask your administrator for the server address and a code. The very first device uses the setup code the server prints when it starts.</p>' +
      '<label>Server address</label><input id="live-url" placeholder="https://your-server.example.com" value="' + esc(l.serverUrl) + '" autocapitalize="off" autocorrect="off"' + (S.lockedServer ? ' readonly' : '') + '>' +
      '<label>This device\'s name</label><input id="live-name" value="' + esc(l.deviceName || 'My phone') + '">' +
      '<label>Setup or pairing code</label><input id="live-code" placeholder="XXXX-XXXX" autocapitalize="characters" autocomplete="off">' +
      '<div class="btnrow"><button class="btn" data-act="live-connect">Connect</button></div><p class="muted" id="live-msg"></p></div>';
  }
  function liveStatusCard() {
    const l = st().live, when = l.lastSync ? new Date(l.lastSync).toLocaleTimeString() : 'not yet';
    const tag = l.lastError ? '<span class="chip rejected">Problem</span>' : Live.isRunning() ? '<span class="chip pending">Syncing…</span>' : '<span class="chip approved">Connected</span>';
    return '<div class="card"><div class="cardhead"><h3>Live Sync</h3>' + tag + '</div>' +
      '<div class="row"><small>Server</small><span>' + esc(l.serverUrl) + '</span></div>' +
      '<div class="row"><small>This device</small><span>' + esc(l.deviceName) + ' · ' + (l.role === 'admin' ? 'Admin phone' : 'Staff phone') + '</span></div>' +
      '<div class="row"><small>Last sync</small><span>' + when + '</span></div>' +
      '<div class="row"><small>Waiting to send</small><span>' + Live.pendingCount() + '</span></div>' +
      (l.lastError ? '<p class="neg">' + esc(l.lastError) + '</p>' : '') +
      '<div class="btnrow"><button class="btn" data-act="live-sync-now">Sync now</button>' + (S.isAccount() ? '' : '<button class="btn ghost" data-act="live-disconnect">Disconnect</button>') + '</div></div>';
  }
  function conflictRow(x) {
    const keys = Array.from(new Set(Object.keys(x.mine).concat(Object.keys(x.theirs)))).filter((k) => k !== 'slip' && k !== 'invoice' && JSON.stringify(x.mine[k]) !== JSON.stringify(x.theirs[k]));
    return '<div class="card fu"><b>' + esc(x.coll) + ' · ' + esc(x.theirs.name || x.theirs.doc || x.docId) + '</b>' +
      keys.slice(0, 5).map((k) => '<div class="row"><small>' + esc(k) + ': server <b>' + esc(shorten(x.theirs[k])) + '</b> · changed copy <b>' + esc(shorten(x.mine[k])) + '</b></small></div>').join('') +
      '<div class="btnrow"><button class="btn sm ghost" data-act="live-resolve" data-id="' + x.id + '" data-keep="server">Keep server copy</button><button class="btn sm" data-act="live-resolve" data-id="' + x.id + '" data-keep="mine">Keep changed copy</button></div></div>';
  }
  function liveAdminCards() {
    const c = Live.cached(), me = st().live.deviceId;
    let h = '<div class="card"><h3>Add a device</h3><p class="muted">' + (S.isAccount() ? 'Phones need no code: add the person in Team &amp; access and they log in. A code is only for the office computer.' : 'Make a one-time code (valid for 15 minutes), then enter it on the other device.') + '</p><div class="btnrow">' +
      (S.isAccount() ? '' : '<button class="btn ghost" data-act="live-code" data-kind="phone">Staff phone</button><button class="btn ghost" data-act="live-code" data-kind="admin-phone">Another admin phone</button>') + '<button class="btn ghost" data-act="live-code" data-kind="connector">Office computer</button></div></div>';
    if (!c) return h + '<div class="card"><p class="muted">Loading devices…</p></div>';
    h += '<div class="card"><h3>Devices</h3>' + (c.error ? '<p class="neg">' + esc(c.error) + '</p>' : '') +
      c.devices.filter((d) => !d.revoked).map((d) => '<div class="row"><div><b>' + esc(d.name) + (d.id === me ? ' (this device)' : '') + '</b><small>' + kindLabel(d) + (d.lastSeen ? ' · seen ' + esc(new Date(d.lastSeen).toLocaleString()) : '') + '</small></div>' + (d.id === me ? '' : '<button class="btn sm ghost" data-act="live-revoke" data-id="' + d.id + '">Remove</button>') + '</div>').join('') + '</div>';
    return h + '<div class="card"><h3>Changes to review</h3>' + (c.conflicts.length ? '<p class="muted">Two devices changed the same record. Nothing was overwritten. Choose which copy to keep.</p>' + c.conflicts.map(conflictRow).join('') : '<p class="muted">No conflicts.</p>') + '</div>';
  }
  views.live = () => {
    const l = st().live;
    if (!l.token) return liveConnectCard();
    return liveStatusCard() + (l.role === 'admin' ? liveAdminCards() : '') +
      (l.rejected.length ? '<div class="card"><h3>Refused by the server</h3><p class="muted">The server checks every payment and total. These were not accepted.</p>' + l.rejected.map((x) => '<div class="row"><small>' + esc(new Date(x.at).toLocaleString()) + ' — ' + esc(x.text) + '</small></div>').join('') + '<div class="btnrow"><button class="btn sm ghost" data-act="live-clear-rejected">Clear</button></div></div>' : '');
  };
  async function liveConnectNow() {
    const msg = (t) => { const m = $('#live-msg'); if (m) m.textContent = t; };
    try {
      msg('Connecting…');
      const url = $('#live-url').value, code = $('#live-code').value, name = ($('#live-name').value || 'My phone').trim();
      const p = await Live.probe(url);
      if (p.seq > 0 && p.serverId !== st().live.serverId && Live.hasLocalData() && !confirm('This server already holds company data. Replace the data on this phone with the data from the server?')) return msg('');
      const r = await Live.connect(url, code, name);
      if (r.adopted) { S.signOut(); showLock('Connected. Sign in with your account from the server.'); toast('Connected. This phone now has the server data.'); }
      else { render(); toast(r.firstDevice ? 'Server set up. This phone is the admin device.' : 'Connected.'); }
    } catch (e) { msg(e.message); }
  }
  function codeDialog(kind, code, expires) {
    const url = st().live.serverUrl;
    const how = kind === 'connector'
      ? '<p>On the office computer, in the connector folder, run:</p><p><code>node connector.js pair --server ' + esc(url) + ' --code ' + esc(code) + '</code></p>'
      : '<p>On the other phone open LedgerFlow, then <b>More → Live Sync</b>. Enter this server address and the code:</p><p><b>' + esc(url) + '</b></p>';
    modal('<h3>' + (kind === 'connector' ? 'Office computer' : kind === 'admin-phone' ? 'Another admin phone' : 'Staff phone') + '</h3><div class="bigcode">' + esc(code) + '</div>' + how + '<p class="muted">Valid until ' + esc(new Date(expires).toLocaleTimeString()) + '. It works once.</p><div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>');
  }

  function adminSettings() {
    const s = st().settings;
    return `
      <div class="card"><h3>Company</h3>
        <form data-submit="settings">
          <label>Company name</label><input name="company" value="${esc(s.company)}">
          <div class="two"><div><label>Currency (SAR shows the riyal sign)</label><input name="currency" value="${esc(s.currency)}"></div>
          <div><label>Invoice prefix</label><input name="invoicePrefix" value="${esc(s.invoicePrefix)}"></div></div>
          <div class="two"><div><label>Bill prefix</label><input name="billPrefix" value="${esc(s.billPrefix)}"></div>
          <div><label>Country code for WhatsApp (966 = Saudi Arabia)</label><input name="countryCode" inputmode="numeric" value="${esc(s.countryCode || '966')}"></div></div>
          <button class="btn">Save settings</button>
        </form></div>
      <div class="card"><h3>Team and access</h3>
        <p class="muted">Add staff, give each person a PIN, and choose which screens and jobs they can use.</p>
        <a class="btn" href="#team">Open team console</a>
      </div>
      <div class="card"><h3>Assign records</h3>
        <p class="muted">Staff see only the receivables and payables assigned to them, unless you give them the "See all records" permission.</p>
        <label>New records go to</label>
        <select id="assign-new">${opts([{ v: 'creator', t: 'Whoever creates them' }].concat(st().team.map((m) => ({ v: m.id, t: m.name }))), s.assignNew || 'creator')}</select>
        <a class="btn" href="#assign">Assign existing records</a>
      </div>
      ${myAccountCard()}
      ${S.isAccount() ? '<div class="card"><h3>Backup</h3><p class="muted">Your company records are kept on the server and copied automatically. Everything your team enters is there, also after a person is removed.</p><button class="btn" data-act="backup">Download a copy</button> <button class="btn ghost" data-act="server-copy">Full copy from the server</button> <button class="btn ghost" data-act="excel-all">Download all data (Excel)</button> <button class="btn ghost" data-act="att-zip">All invoices (ZIP)</button></div>' : `<div class="card"><h3>Backup &amp; restore</h3>
        <p class="muted">All data lives on this device. Take a backup regularly.</p>
        <div class="btnrow"><button class="btn" data-act="backup">Download backup</button><button class="btn ghost" data-act="excel-all">All data (Excel)</button><button class="btn ghost" data-act="att-zip">All invoices (ZIP)</button><label class="btn ghost filebtn">Restore<input type="file" id="restore-file" accept=".json,application/json" hidden></label></div>
      </div>
`}
      <div class="card"><h3>Activity</h3>${st().activity.slice(0, 15).map((a) => `<div class="row"><small>${new Date(a.at).toLocaleString()} — ${esc(a.text)}</small></div>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>
      ${S.isAccount() ? '' : `<div class="card"><h3>Try the app</h3><p class="muted">Fill the app with example contacts, invoices, bills, payments and expenses. This replaces everything on this device. Afterwards sign in as Admin with PIN 1234 (Ahmed 1111, Fatima 2222).</p><button class="btn ghost" data-act="sample">Load sample data</button></div>
      <div class="card"><button class="btn danger" data-act="reset">Erase all data on this device</button></div>`}`;
  }
  views.settings = () => '<div class="card"><h3>Language</h3><p class="muted">Choose the language of the app. You can change it again at any time.</p>' + I18n.picker() + '</div>' + (S.isAdmin() ? adminSettings() : myAccountCard());

  views.more = () => {
    const items = [
      ['contacts', '👥', 'Contacts', S.can('view_contacts')], ['reports', '📊', 'Reports', S.can('view_reports')],
      ['help', '🎓', 'Help library', true], ['sync', '🔄', 'Sync Center', S.isAdmin()], ['live', '🔌', 'Live Sync', S.isAdmin()],
      ['team', '🛡️', 'Team & access', S.isAdmin()], ['settings', '⚙️', S.isAdmin() ? 'Settings' : 'My account', true], ['followups', '📞', 'Follow-ups', true]
    ].filter((x) => x[3]);
    return '<div class="menu">' + items.map((x) => '<a class="card tile" href="#' + x[0] + '"><span>' + x[1] + '</span>' + x[2] + '</a>').join('') +
      (S.isAccount() ? '' : '<button class="card tile" data-act="acc-open"><span>🏢</span>Company account</button>') +
      '<button class="card tile" data-act="signout"><span>🔒</span>' + (S.isAccount() ? 'Lock' : 'Sign out') + '</button></div>' + (window.PWA ? PWA.card() : '');
  };


  /* ---------- Help library and "what's new" ---------- */
  const lessonHasVideo = (id) => { const l = Library.lesson(id); return !!(l && l.video); };
  views.help = () => {
    Library.markSeen();
    const un = new Set(Library.unseen().map((r) => r.id));
    return '<div class="card"><h3>What\'s new</h3>' + Library.RELEASES.map((r) => '<div class="row tap" data-act="open-lesson" data-id="' + r.lesson + '"><div><b>' + esc(r.title) + '</b><small>' + esc(r.date) + ' · ' + esc(r.text) + '</small></div><span>' + (lessonHasVideo(r.lesson) ? '🎬' : '›') + '</span></div>').join('') + '</div>' +
      '<h4>Lessons</h4><p class="muted">Short steps, and a video for the main functions. Tap a lesson.</p><div class="menu">' +
      Library.LESSONS.map((l) => '<button class="card tile" data-act="open-lesson" data-id="' + l.id + '"><span>' + l.icon + '</span>' + esc(l.title) + (l.video ? ' 🎬' : '') + '</button>').join('') + '</div><p class="muted center notr">LedgerFlow · ' + esc(Library.RELEASES[0].date) + '</p>';
  };
  function lessonModal(id) {
    const l = Library.lesson(id); if (!l) return;
    modal('<h3><span>' + l.icon + '</span> ' + esc(l.title) + '</h3>' +
      (l.video ? '<video controls playsinline preload="metadata" style="width:100%;max-height:60vh;border-radius:12px;background:#000" src="' + esc(l.video) + '"></video><p class="muted">The video needs an internet connection.</p>' : '') +
      '<ol class="lesson" style="padding-left:20px;line-height:1.5">' + l.steps.map((t) => '<li style="margin:8px 0">' + esc(t) + '</li>').join('') + '</ol>' +
      '<div class="btnrow"><button class="btn" data-act="lesson-go" data-to="' + l.go + '">Try it now</button><button class="btn ghost" data-act="close">Close</button></div>');
  }
  /* once after an update: what is new, with a way to the lesson or video */
  function announce() {
    if (!S.signedIn() || lockOpen() || $('#modal').classList.contains('open')) return;
    const un = Library.unseen(); if (!un.length) return;
    Library.markSeen();
    modal('<h3>🎉 New in LedgerFlow</h3>' + un.map((r) => '<div class="row tap" data-act="open-lesson" data-id="' + r.lesson + '"><div><b>' + esc(r.title) + '</b><small>' + esc(r.text) + '</small></div><span>' + (lessonHasVideo(r.lesson) ? '🎬 Watch' : 'Learn') + '</span></div>').join('') +
      '<div class="btnrow"><button class="btn" data-act="go-help">Open the Help library</button><button class="btn ghost" data-act="close">Close</button></div>');
  }

  /* ---------- modals / forms ---------- */
  function recordForm(kind) {
    const K = KINDS[kind]; recAtt = null;
    modal(`<h3>New ${K.one}</h3><form data-submit="record" data-kind="${kind}">
      <label>${K.who}</label><select name="contactId" id="rec-contact">${contactOpts(K.type) + (S.can('add_contacts') ? '<option value="__new__">+ Add new ' + K.who.toLowerCase() + '…</option>' : '')}</select>
      <div id="newc-box" hidden><div class="two"><div><label>New ${K.who.toLowerCase()} name</label><input name="newName"></div><div><label>Phone (WhatsApp)</label><input name="newPhone" inputmode="tel" placeholder="0501234567 or +966501234567"></div></div></div>
      <div class="two"><div><label>Total amount</label><input name="total" type="number" step="0.01" min="0" inputmode="decimal"></div>
      <div><label>${kind === 'receivables' ? 'Invoice' : 'Bill'} no. (optional)</label><input name="doc" placeholder="auto"></div></div>
      <div class="two"><div><label>Date</label><input name="date" type="date" value="${S.today()}"></div><div><label>Due date</label><input name="due" type="date" value="${S.today()}"></div></div>

      <label>Note</label><input name="note">
      <label>${kind === 'receivables' ? 'Invoice' : 'Bill'} or slip (optional)</label>
      ${attachButtons('rec', 'recfile')}
      <p class="muted" id="rec-info">Attach any file: from the gallery, WhatsApp, Files or a document. It is kept as a PDF where possible. You can skip this.</p>
      <div class="btnrow"><button class="btn">Save</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>
      ${!st().contacts.some((c) => c.type === K.type) ? `<p class="muted">${S.can('add_contacts') ? 'No ' + K.who.toLowerCase() + 's yet. Choose “+ Add new ' + K.who.toLowerCase() + '…” in the list above.' : 'No ' + K.who.toLowerCase() + 's yet. Ask the admin to add one.'}</p>` : ''}`);
  }

  const contactOf = (r) => S.contact(r.contactId);
  function recordDetail(kind, id) {
    const r = st()[kind].find((x) => x.id === id); if (!r) return;
    const pays = st().payments.filter((p) => p.kind === kind && p.recordId === id);
    const pend = S.pendingOf(kind, r); const s = S.statusOf(kind, r);
    modal(`<h3>${esc(r.doc)} ${chip(s)}</h3>
      <div class="row"><div><b>${esc(S.contactName(r.contactId))}</b><small class="${contactOf(r) && contactOf(r).phone ? '' : 'neg'}">${contactOf(r) && contactOf(r).phone ? esc(contactOf(r).phone) : 'No mobile number yet'}</small></div>${S.can('add_contacts') && contactOf(r) ? `<button class="btn sm ghost" data-act="edit-contact" data-id="${r.contactId}" data-bk="${kind}" data-bid="${id}">${contactOf(r).phone ? 'Edit contact' : '＋ Add mobile number'}</button>` : ''}</div>
      <p><small class="muted">Date ${esc(r.date)} · Due ${esc(r.due)}${r.note ? ' · ' + esc(r.note) : ''}</small></p>
      <div class="grid3"><div class="card stat"><small>Total</small><b>${money(r.total)}</b></div><div class="card stat"><small>Paid</small><b>${money(S.paidOf(kind, id))}</b></div><div class="card stat"><small>Pending</small><b class="${pend > 0 ? 'neg' : 'pos'}">${money(pend)}</b></div></div>
      ${r.attachment ? '<div class="row"><div><b>Attachment</b><small>' + esc(r.attachmentName || 'file') + '</small></div><button class="btn sm ghost" data-act="view-att" data-kind="' + kind + '" data-id="' + r.id + '">View</button></div>' : ''}
      ${kind === 'receivables' && pend > 0 ? followBlock(r) : ''}
      <h4>Payments</h4>${pays.length ? pays.map((p) => `<div class="row"><div><b>${money(p.amount)}</b><small>${esc(p.no)} · ${esc(p.date)} · ${esc(p.method)}${p.slip ? ' · slip attached' : ''}</small></div><button class="btn sm ghost" data-act="receipt" data-id="${p.id}">Receipt</button></div>`).join('') : '<p class="muted">No payments yet.</p>'}
      ${pend > 0 && S.can('record_payments') ? `<h4>${kind === 'receivables' ? 'Record payment received' : 'Record payment made'}</h4>
      <form data-submit="payment" data-kind="${kind}" data-id="${id}">
        <div class="two"><div><label>Amount</label><input name="amount" type="number" step="0.01" min="0" inputmode="decimal" value="${pend}"></div>
        <div><label>Date</label><input name="date" type="date" value="${S.today()}"></div></div>
        <div class="two"><div><label>Method</label><select name="method" id="pay-method">${opts([{ v: 'Cash', t: 'Cash' }, { v: 'Bank', t: 'Bank' }])}</select></div><div><label>Note</label><input name="note"></div></div>
        <div id="bank-box" hidden>
          <label>Bank reference / transaction no. (optional)</label><input name="ref" placeholder="e.g. TRX-48213">
        </div>
        <label>Payment slip (optional)</label>
        ${attachButtons('slip', 'slipfile')}
        <p class="muted" id="slip-info">Attach the client's slip from the gallery, Files or WhatsApp. It is kept as a PDF where possible. You can skip this.</p>
        <button class="btn">Save payment</button></form>` : ''}
      <div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  function receipt(id) {
    const p = st().payments.find((x) => x.id === id); if (!p) return;
    const rec = st()[p.kind].find((x) => x.id === p.recordId) || {};
    const mt = (n) => S.moneyText(n);
    const text = `${st().settings.company}\nPayment receipt ${p.no}\nDate: ${p.date}\n${p.kind === 'receivables' ? 'Received from' : 'Paid to'}: ${S.contactName(p.contactId)}\nAgainst: ${rec.doc || ''}\nAmount: ${mt(p.amount)}\nMethod: ${p.method}${p.ref ? '\nBank ref: ' + p.ref : ''}\nBalance after: ${mt(rec.id ? S.pendingOf(p.kind, rec) : 0)}`;
    modal(`<div class="receipt" id="receipt"><h3>${esc(st().settings.company)}</h3><p class="muted">Payment receipt</p>
      <table><tr><td>No.</td><td>${esc(p.no)}</td></tr><tr><td>Date</td><td>${esc(p.date)}</td></tr><tr><td>${p.kind === 'receivables' ? 'Received from' : 'Paid to'}</td><td>${esc(S.contactName(p.contactId))}</td></tr><tr><td>Against</td><td>${esc(rec.doc || '')}</td></tr><tr><td>Method</td><td>${esc(p.method)}</td></tr>${p.ref ? '<tr><td>Bank ref.</td><td>' + esc(p.ref) + '</td></tr>' : ''}<tr><td>Amount</td><td><b>${money(p.amount)}</b></td></tr><tr><td>Balance after</td><td>${money(rec.id ? S.pendingOf(p.kind, rec) : 0)}</td></tr></table></div>
      <div class="btnrow noprint">${p.slip ? '<button class="btn ghost" data-act="view-slip" data-id="' + p.id + '">View slip</button>' : ''}<button class="btn" data-act="receipt-pdf" data-id="${p.id}">Download PDF</button><button class="btn ghost" data-act="share" data-text="${esc(text)}">Share</button><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  /* back = { kind, id }: the receivable or payable to return to after saving (so a forgotten mobile number can be added from it) */
  function contactForm(c, back) {
    modal(`<h3>${c ? 'Edit' : 'New'} contact</h3><form data-submit="contact">
      <input type="hidden" name="id" value="${c ? c.id : ''}"><input type="hidden" name="backKind" value="${back ? back.kind : ''}"><input type="hidden" name="backId" value="${back ? back.id : ''}">
      <label>Name</label><input name="name" value="${esc(c ? c.name : '')}">
      <div class="two"><div><label>Type</label><select name="type">${opts([{ v: 'client', t: 'Client' }, { v: 'supplier', t: 'Supplier' }], c ? c.type : 'client')}</select></div>
      <div><label>Phone (WhatsApp)</label><input name="phone" inputmode="tel" placeholder="0501234567 or +966501234567" value="${esc(c ? c.phone : '')}"></div></div>
      <label>Email</label><input name="email" type="email" value="${esc(c ? c.email : '')}">
      <label>Note</label><input name="note" value="${esc(c ? c.note : '')}">
      <div class="btnrow"><button class="btn">Save</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>`);
  }

  function contactDetail(id) {
    const c = S.contact(id); if (!c) return;
    const b = contactBalance(id);
    const recs = st().receivables.filter((x) => x.contactId === id), pays = st().payables.filter((x) => x.contactId === id);
    const pm = st().payments.filter((p) => p.contactId === id).slice().reverse();
    modal(`<h3>${esc(c.name)}</h3><p class="muted">${esc(c.type)} ${c.phone ? '· ' + esc(c.phone) : ''} ${c.email ? '· ' + esc(c.email) : ''}</p>
      <div class="grid3"><div class="card stat"><small>They owe us</small><b class="pos">${money(b.rec)}</b></div><div class="card stat"><small>We owe them</small><b class="neg">${money(b.pay)}</b></div><div class="card stat"><small>Net</small><b>${money(b.net)}</b></div></div>
      <div class="btnrow">${S.can('add_contacts') ? `<button class="btn ghost" data-act="edit-contact" data-id="${id}">Edit</button>` : ''}${c.phone && b.rec > 0 ? `<button class="btn ghost" data-act="remind-contact" data-id="${id}">WhatsApp reminder</button>` : ''}</div>
      <h4>Receivables</h4>${recs.map((r) => `<div class="row tap" data-act="open-record" data-kind="receivables" data-id="${r.id}"><div><b>${esc(r.doc)}</b><small>due ${esc(r.due)}</small></div><div class="right"><b>${money(S.pendingOf('receivables', r))}</b>${chip(S.statusOf('receivables', r))}</div></div>`).join('') || '<p class="muted">None.</p>'}
      <h4>Payables</h4>${pays.map((r) => `<div class="row tap" data-act="open-record" data-kind="payables" data-id="${r.id}"><div><b>${esc(r.doc)}</b><small>due ${esc(r.due)}</small></div><div class="right"><b>${money(S.pendingOf('payables', r))}</b>${chip(S.statusOf('payables', r))}</div></div>`).join('') || '<p class="muted">None.</p>'}
      <h4>Payments</h4>${pm.map((p) => `<div class="row tap" data-act="open-record" data-kind="${p.kind}" data-id="${p.recordId}"><div><b>${money(p.amount)}</b><small>${esc(p.no)} · ${esc(p.date)} · ${p.kind === 'receivables' ? 'received' : 'paid'}</small></div></div>`).join('') || '<p class="muted">None.</p>'}
      <div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  function openWhatsApp(num, msg) {
    const url = 'https://wa.me/' + num + '?text=' + encodeURIComponent(msg);
    const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    if (native) { window.location.href = url; return; } /* the Android app hands the link to WhatsApp; a new window would be ignored */
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
  }
  function whatsapp(contactId, pending, doc) {
    const c = S.contact(contactId); if (!c || !c.phone) { if (c && S.can('add_contacts')) { contactForm(c); toast('Add the mobile number, then send the reminder again.'); return; } return toast('Add a phone number to this contact first.', true); }
    const msg = I18n.t(`Hello ${c.name}, this is a friendly reminder from ${st().settings.company}: ${S.moneyText(pending)} is pending${doc ? ' on ' + doc : ''}. Thank you.`);
    const num = Scan.waNumber(c.phone, st().settings.countryCode);
    if (!num) return toast('The phone number for ' + c.name + ' (' + c.phone + ') does not look right. Edit the contact and write it like 0501234567 or +966501234567.', true);
    openWhatsApp(num, msg);
  }

  function expenseForm() {
    modal(`<h3>Add expense</h3><form data-submit="expense">
      <div class="two"><div><label>Amount</label><input name="amount" type="number" step="0.01" min="0" inputmode="decimal"></div><div><label>Date</label><input name="date" type="date" value="${S.today()}"></div></div>
      <label>Category</label><select name="category">${opts(st().categories.map((c) => ({ v: c, t: c })))}</select>
      <label>Note</label><input name="note">
      <label>Receipt number</label><input value="${S.nextExpenseNo()}" readonly aria-label="Receipt number, filled in automatically">
      <label>Invoice or receipt</label>
      ${attachButtons('exp', 'invfile')}
      <img id="exp-prev" class="slipimg" alt="" hidden><button type="button" class="btn ghost sm" id="exp-recrop" data-act="exp-recrop" hidden>✂️ Crop again</button>
      <p class="muted" id="exp-info">Photos and documents become a PDF. For a photo, the amount and date are read for you.</p>
      <label>Number printed on the receipt (optional)</label><input name="ref">
      ${S.can('approve_expenses') ? '' : '<p class="muted">Your expense will be sent to the admin for approval.</p>'}
      <div class="btnrow"><button class="btn">Save</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>`);
  }

  /* ---------- sign-in, permissions and the team console ---------- */
  const account = window.AccountUI({ $, esc, modal, closeModal, toast, render: (k) => render(k), opts, fd, showLock: (m) => showLock(m), hideLock: () => hideLock(), afterSignIn: () => afterSignIn(), openWhatsApp });
  let lockPick = '', lockPin = '', setupFirst = null, hiddenAt = 0;
  const ROUTE_PERM = { receivables: 'view_receivables', payables: 'view_payables', expenses: 'view_expenses', contacts: 'view_contacts', reports: 'view_reports' };
  const ADMIN_ONLY = ['sync', 'live', 'team', 'assign'];
  function allowed(r) { if (ADMIN_ONLY.includes(r)) return S.isAdmin(); return !ROUTE_PERM[r] || S.can(ROUTE_PERM[r]); }

  function lockOpen() { return !$('#lock').hidden; }
  function showLock(msg) {
    $('#view').innerHTML = ''; closeModal();
    $('#lock').hidden = false; document.body.classList.add('locked');
    drawLock(msg);
  }
  function hideLock() { $('#lock').hidden = true; document.body.classList.remove('locked'); }
  function drawLock(msg) {
    const other = account.screen(msg);
    if (other) { $('#lock').innerHTML = other; return; }
    const mine = S.isAccount();
    if (bioAuto && mine && Bio.enabled() && st().live.token) { bioAuto = false; setTimeout(bioUnlock, 200); }
    if (mine) lockPick = st().me;
    const setup = !S.hasAdminPin(), users = st().team;
    if (!users.some((u) => u.id === lockPick)) lockPick = (users.find((u) => u.id === st().me) || users[0]).id;
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
    $('#lock').innerHTML = '<div class="lockbox"><h2>LedgerFlow</h2><p class="muted center">' + esc(st().settings.company) + '</p>' + I18n.picker() +
      (setup ? '<p class="center">' + (setupFirst === null ? 'Welcome. Create a PIN for the admin account (4 to 6 digits).' : 'Enter the same PIN again to confirm.') + '</p>'
        : mine ? '<p class="center"><b>' + esc(S.user().name) + '</b><br><span class="muted">Enter your PIN</span></p>'
        : '<label>Who is signing in?</label><select id="lock-user">' + opts(users.map((u) => ({ v: u.id, t: u.name + (u.blocked ? ' (blocked)' : '') })), lockPick) + '</select>') +
      '<div class="dots">' + '●'.repeat(lockPin.length) + '<span class="dim">' + '○'.repeat(Math.max(0, (setup ? 4 : (S.pinLenOf(lockPick) || 4)) - lockPin.length)) + '</span></div>' +
      '<div class="err">' + esc(msg || '') + '</div>' +
      (mine && Bio.enabled() && st().live.token ? '<button type="button" class="btn wide" data-act="bio-unlock">🔓 Unlock with face / fingerprint</button>' : '') +
      '<div class="pad">' + keys.map((k) => '<button type="button" data-key="' + k + '">' + k + '</button>').join('') + '</div>' +
      '<div class="center">' + (mine ? '<button type="button" class="linkbtn" data-act="acc-relogin">Forgot PIN or switch account</button>' : '<button type="button" class="linkbtn" data-act="acc-open">Log in or create a company account</button>') + '</div></div>';
  }
  /* face / fingerprint: the phone checks the person, then the kept sign-in opens */
  let bioAuto = false;
  function bioUnlock() {
    Bio.verify().then((ok) => {
      if (ok && st().live.token && S.resume(Bio.userId() || st().me)) { lockPin = ''; afterSignIn(); }
      else if (lockOpen()) drawLock(ok ? 'Please log in again.' : 'The face or fingerprint check did not work. Use your PIN.');
    });
  }
  function pressKey(k) {
    if (k === '⌫') lockPin = lockPin.slice(0, -1);
    else if (k === 'OK') return submitLock();
    else if (/^\d$/.test(k) && lockPin.length < 6) lockPin += k;
    const want = S.hasAdminPin() ? S.pinLenOf(lockPick) : 0;
    if (want && lockPin.length === want) return submitLock();
    drawLock();
  }
  function submitLock() {
    if (!/^\d{4,6}$/.test(lockPin)) return drawLock('Enter 4 to 6 digits.');
    try {
      if (!S.hasAdminPin()) {
        if (setupFirst === null) { setupFirst = lockPin; lockPin = ''; return drawLock(); }
        if (setupFirst !== lockPin) { setupFirst = null; lockPin = ''; return drawLock('The PINs did not match. Start again.'); }
        S.setupAdminPin(lockPin); S.signIn(S.firstAdminId(), lockPin); setupFirst = null;
      } else S.signIn(lockPick, lockPin);
      lockPin = ''; afterSignIn();
    } catch (e) { lockPin = ''; drawLock(e.message || String(e)); }
  }
  function afterSignIn() {
    hideLock();
    if (location.hash && location.hash !== '#home') location.hash = '#home';
    render();
    const nf = S.newFollowUps().length;
    setTimeout(announce, 1500);
    toast(nf ? 'Welcome, ' + S.user().name + '. You have ' + nf + ' new follow-up' + (nf > 1 ? 's' : '') + '.' : 'Welcome, ' + S.user().name);
  }

  function permCount(m) { return Object.keys(m.perm || {}).filter((k) => m.perm[k]).length; }
  const FREE_PIN = '<button type="button" class="linkbtn" data-act="free-pin">Suggest a free PIN</button>';
  const PIN_INPUT = (name, label) => '<label>' + label + '</label><input name="' + name + '" type="password" inputmode="numeric" maxlength="6" autocomplete="off">';

  function homeLite() {
    const tiles = [['receivables', '⬇️', 'Receivables'], ['payables', '⬆️', 'Payables'], ['expenses', '🧾', 'Expenses'], ['contacts', '👥', 'Contacts'], ['reports', '📊', 'Reports']].filter((t) => allowed(t[0]));
    return '<div class="card"><h3>Welcome, ' + esc(S.user().name) + '</h3><p class="muted">' + (tiles.length ? 'Choose what you want to do.' : 'The admin has not given you access to any screen yet.') + '</p></div>' + fuCard() +
      (tiles.length ? '<div class="menu">' + tiles.map((t) => '<a class="card tile" href="#' + t[0] + '"><span>' + t[1] + '</span>' + t[2] + '</a>').join('') + '</div>' : '');
  }

  function myAccountCard() {
    if (S.isAccount()) return account.accountCard();
    const u = S.user();
    const list = [].concat.apply([], S.PERMS.map((g) => g[1].filter((p) => S.can(p[0])).map((p) => p[1])));
    return '<div class="card"><h3>My account</h3><p><b>' + esc(u.name) + '</b> · ' + (u.role === 'admin' ? 'Admin' : 'Staff') + '</p>' +
      '<p class="muted">' + esc(u.role === 'admin' ? 'Full access to every screen and job.' : (list.join(', ') || 'No access yet. Ask the admin.')) + '</p>' +
      '<form data-submit="mypin"><div class="two"><div>' + PIN_INPUT('cur', 'Current PIN') + '</div><div>' + PIN_INPUT('pin', 'New PIN') + '</div></div><button class="btn">Change my PIN</button></form>' +
      '<div class="btnrow"><button class="btn ghost" data-act="signout">Sign out</button></div></div>';
  }

  views.team = () => {
    if (S.isAccount()) return account.teamView();
    const team = st().team;
    return '<div class="card"><h3>People</h3><p class="muted">Admins can open every screen. Staff get only what you switch on under Access. A blocked person cannot sign in.</p>' +
      team.map((m) => {
        const status = m.blocked ? '<span class="chip rejected">Blocked</span>' : (m.pinHash ? '<span class="chip approved">Active</span>' : '<span class="chip pending">No PIN</span>');
        const self = m.id === st().me;
        return '<div class="row"><div><b>' + esc(m.name) + (self ? ' (you)' : '') + '</b><small>' + (m.role === 'admin' ? 'Admin · full access' : 'Staff · ' + permCount(m) + ' permissions') + '</small>' + status + '</div><div class="mini col">' +
          '<button class="btn sm ghost" data-act="team-access" data-id="' + m.id + '">Access</button>' +
          '<button class="btn sm ghost" data-act="team-pin" data-id="' + m.id + '">' + (m.pinHash ? 'Reset PIN' : 'Set PIN') + '</button>' +
          (self ? '' : '<button class="btn sm ghost" data-act="team-block" data-id="' + m.id + '">' + (m.blocked ? 'Unblock' : 'Block') + '</button><button class="btn sm ghost danger" data-act="team-remove" data-id="' + m.id + '">Remove</button>') + '</div></div>';
      }).join('') + '</div>' +
      '<div class="card"><h3>Add a team member</h3><form data-submit="member"><label>Name</label><input name="name" placeholder="e.g. Ahmed Hassan">' +
      '<div class="two"><div>' + PIN_INPUT('pin', 'PIN (4 to 6 digits, different for each person)') + FREE_PIN + '</div><div><label>Role</label><select name="role"><option value="member">Staff</option><option value="admin">Admin</option></select></div></div>' +
      '<label>Start with</label><select name="preset">' + opts(Object.keys(S.PRESETS).map((k) => ({ v: k, t: S.PRESETS[k].label })), 'field') + '</select>' +
      '<p class="muted">You can fine-tune every permission afterwards under Access.</p><button class="btn">Add member</button></form></div>';
  };

  views.assign = () => {
    const team = st().team;
    const block = (kind, title) => {
      const list = st()[kind].filter((r) => S.pendingOf(kind, r) > 0).slice().reverse();
      return '<div class="card"><h3>' + title + '</h3>' + (list.length ? list.map((r) => '<div class="row"><div><b>' + esc(S.contactName(r.contactId)) + '</b><small>' + esc(r.doc) + ' · ' + money(S.pendingOf(kind, r)) + '</small></div><select class="asel" data-assign-kind="' + kind + '" data-assign-id="' + r.id + '">' + opts(team.map((m) => ({ v: m.id, t: m.name })), r.assignee) + '</select></div>').join('') : '<p class="muted">Nothing outstanding.</p>') + '</div>';
    };
    return '<div class="card"><p class="muted">Choose which team member each outstanding receivable and payable is assigned to. Staff only see records assigned to them, unless you give them the “See all records” permission. Fully paid records are not listed.</p></div>' + block('receivables', 'Receivables') + block('payables', 'Payables');
  };

  function accessDialog(id) {
    const m = st().team.find((x) => x.id === id); if (!m) return;
    const isA = m.role === 'admin';
    const group = (g) => '<h4>' + g[0] + '</h4>' + g[1].map((p) => '<label class="chk"><input type="checkbox" name="perm" value="' + p[0] + '"' + (isA || (m.perm && m.perm[p[0]]) ? ' checked' : '') + (isA ? ' disabled' : '') + '> ' + esc(p[1]) + '</label>').join('');
    modal('<h3>Access · ' + esc(m.name) + '</h3><form data-submit="access" data-id="' + id + '">' +
      '<div class="two"><div><label>Role</label><select name="role" id="acc-role">' + opts([{ v: 'member', t: 'Staff' }, { v: 'admin', t: 'Admin' }], isA ? 'admin' : 'member') + '</select></div>' +
      '<div><label>Apply a preset</label><select id="acc-preset">' + opts([{ v: '', t: 'Choose…' }].concat(Object.keys(S.PRESETS).map((k) => ({ v: k, t: S.PRESETS[k].label })))) + '</select></div></div>' +
      '<div id="acc-perms">' + S.PERMS.map(group).join('') + '</div>' +
      '<p class="muted">Admins always have full access. Sync Center, Live Sync, Team and assigning records are admin-only.</p>' +
      '<div class="btnrow"><button class="btn">Save access</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>');
  }
  function pinDialog(id) {
    const m = st().team.find((x) => x.id === id); if (!m) return;
    modal('<h3>' + (m.pinHash ? 'Reset' : 'Set') + ' PIN · ' + esc(m.name) + '</h3><form data-submit="setpin" data-id="' + id + '">' + PIN_INPUT('pin', 'New PIN (4 to 6 digits, different for each person)') + FREE_PIN +
      '<div class="btnrow"><button class="btn">Save PIN</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>');
  }

  /* ---------- Sync Center import flow ---------- */
  let imp = null;
  const FIELD_TXT = (f) => I18n.t(Importer.FIELD_LABEL[f] || f);
  async function onImportFiles(files) {
    const area = $('#imp-area'); imp = null; area.innerHTML = '<p class="muted">Reading your files…</p>';
    try {
      const res = await Importer.analyze(files, S); imp = { res };
      const sheets = res.sheets.map((sh) => {
        if (!sh.entity) return `<div class="row"><div><b>${esc(sh.file)}${sh.sheet ? ' / ' + esc(sh.sheet) : ''}</b><small>${esc(I18n.t(sh.problem || 'I could not tell what this sheet holds.'))}</small></div></div>`;
        const c = sh.counts, cols = sh.columns.filter((x) => x.field).map((x) => `${esc(x.header)} → ${esc(FIELD_TXT(x.field))}`).join(' · ');
        const bad = sh.rows.filter((r) => r.action === 'ERROR').slice(0, 5).map((r) => `<small>${esc('Line ' + r.line)}: ${esc(I18n.t(r.error))}</small>`).join('');
        return `<div class="row" style="display:block"><b>${esc(sh.file)}${sh.sheet ? ' / ' + esc(sh.sheet) : ''}</b> · ${esc(I18n.t(IMP_LABEL[sh.entity]))}<br>
          <span class="chip open">${c.NEW} new</span> <span class="chip partial">${c.UPDATE} update</span> <span class="chip paid">${c.SKIP} skip</span> <span class="chip overdue">${c.ERROR} error</span><br>
          <small class="muted">${esc(cols)}</small>${bad ? '<br>' + bad : ''}</div>`;
      }).join('');
      const doing = res.sheets.reduce((n, sh) => n + sh.counts.NEW + sh.counts.UPDATE, 0) + res.links.length;
      area.innerHTML = '<h4>' + I18n.t('What I found') + '</h4>' + sheets +
        (res.links.length ? `<p>${esc(res.links.length + ' file(s) will be attached to their invoice or expense.')}</p>` : '') +
        (res.unmatched.length ? `<p class="muted">${esc(res.unmatched.length + ' file(s) could not be matched to anything: ' + res.unmatched.slice(0, 5).join(', '))}</p>` : '') +
        (res.notes || []).map((n) => `<p class="muted">${esc(I18n.t(n))}</p>`).join('') +
        `<div class="btnrow"><button class="btn" data-act="import-go" ${doing ? '' : 'disabled'}>Import</button></div><p class="muted">Importing the same file again changes nothing.</p>`;
    } catch (e) { area.innerHTML = ''; toast(e.message || String(e), true); }
  }
  const exportBook = (list, attFile) => Xlsx.workbook(list.map((k) => ({ name: IMP_LABEL[k], rows: Importer.exportRows(k, S, attFile) })));
  const attYes = (k, o) => (o.attachment || o.invoice || o.slip ? 'Yes' : '');

  /* ---------- actions ---------- */
  /* ---------- optional bank slip ---------- */
  let slip = null;
  function resetSlip() { slip = null; }
  function compressImage(file, done) {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const sc = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      done(c.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Could not read that image.', true); };
    img.src = url;
  }
  function onSlip(file) {
    const info = $('#slip-info');
    const set = (data, nm) => { nm = nm || file.name; slip = { data, name: nm }; info.textContent = 'Attached: ' + nm + ' (' + Math.round(data.length / 1024) + ' KB). Pick another file to replace it.'; };
    if (/^image\//.test(file.type) && file.type !== 'image/heic' && file.type !== 'image/heif') return compressImage(file, (data) => { set(data); readSlip(file); });
    Attach.toPdf(file).then((r) => { set(r.data, r.name); if (r.note) toast(r.note); })
      .catch((e) => { $('#slip-file').value = ''; resetSlip(); toast(e.message, true); });
  }

  /* ---------- the four ways to attach a file: photo library, camera, any file, WhatsApp ---------- */
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function attachButtons(p, name) { /* p = 'slip' | 'rec' | 'exp'; the "-file" input keeps the old id and name */
    return '<div class="attach">' +
      '<label class="btn ghost sm" for="' + p + '-lib">🖼️ Photo library</label><input type="file" id="' + p + '-lib" class="pick" accept="image/*">' +
      '<label class="btn ghost sm" for="' + p + '-cam">📷 Take photo</label><input type="file" id="' + p + '-cam" class="pick" accept="image/*" capture="environment">' +
      '<label class="btn ghost sm" for="' + p + '-file">📁 Choose file</label><input type="file" id="' + p + '-file" name="' + name + '" class="pick" accept="*/*">' +
      '<a class="btn ghost sm wa" href="whatsapp://" data-act="wa-open" data-p="' + p + '">' + WA_SVG + ' WhatsApp</a></div>';
  }
  /* Photos go through the crop editor first (finds the slip, straightens it, removes shadows); other files pass straight through */
  const sizeText = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function cropThen(file, fn, input) {
    (window.Crop ? Crop.open(file) : Promise.resolve(file)).then((f) => {
      if (!f) { if (input) input.value = ''; return; }
      if (window.Crop && Crop.lastError && f === file) toast('This photo could not be opened for cropping, so it is attached as it is.', true);
      else if (f.cropInfo && f.cropInfo.to < f.cropInfo.from) toast('Cropped: ' + sizeText(f.cropInfo.from) + ' → ' + sizeText(f.cropInfo.to) + '. Space saved.');
      fn(f);
    }).catch(() => fn(file));
  }
  /* WhatsApp does not let other apps take its pictures. So: open the slip in WhatsApp, take a screenshot, come back, and the
     screenshot is one tap away (it is the newest picture in the library); it is then cropped and attached like any photo. */
  const WA_KEY = 'lf_wa_shot', WA_TARGET = { slip: () => onSlip, rec: () => onRecordFile, exp: () => onInvoice };
  function waHelp(p) {
    const info = $('#' + p + '-info'); if (!info) return;
    info.textContent = isIOS
      ? 'WhatsApp is opening. Open the slip, then take a screenshot (side button + volume up). Come back here: your screenshot is offered at once, ready to crop.'
      : 'WhatsApp is opening. Open the slip, then take a screenshot (power + volume down). Come back here: your screenshot is offered at once, ready to crop.';
  }
  function waReturn() {
    let f; try { f = JSON.parse(localStorage.getItem(WA_KEY) || 'null'); } catch (e) { f = null; }
    if (!f || Date.now() - f.at > 45 * 60 * 1000) { localStorage.removeItem(WA_KEY); return; }
    if (document.getElementById('wa-back')) return; localStorage.removeItem(WA_KEY);
    const canCapture = !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia;
    const box = document.createElement('div'); box.id = 'wa-back'; box.style.cssText = 'position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:20px';
    box.innerHTML = '<div class="card" style="max-width:380px;width:100%;text-align:center"><h3>Welcome back</h3><p>Did you take a screenshot of the slip? Tap below and choose it: it is the newest picture.</p>' +
      '<label class="btn wide" for="wa-shot">📸 Add my screenshot</label><input type="file" id="wa-shot" class="pick" accept="image/*">' +
      (canCapture ? '<button class="btn ghost wide" id="wa-cap" type="button" style="margin-top:8px">🖥️ Capture the screen</button>' : '') +
      '<button class="btn ghost wide" id="wa-no" type="button" style="margin-top:8px">Not now</button></div>';
    document.body.appendChild(box);
    const got = (file) => { box.remove(); if (!file) return; const fn = WA_TARGET[f.p] && $('#' + f.p + '-info') ? WA_TARGET[f.p]() : null;
      cropThen(file, fn || ((g) => { shared = [g]; offerShared(); })); };
    box.querySelector('#wa-shot').addEventListener('change', (e) => got(e.target.files[0]));
    box.querySelector('#wa-no').addEventListener('click', () => box.remove());
    const cap = box.querySelector('#wa-cap');
    if (cap) cap.addEventListener('click', async () => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true }), v = document.createElement('video'); v.srcObject = stream; await v.play(); await new Promise((r) => setTimeout(r, 400));
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); stream.getTracks().forEach((t) => t.stop());
        c.toBlob((b) => got(new File([b], 'screenshot.png', { type: 'image/png' })), 'image/png');
      } catch (e) { toast('Could not capture the screen.', true); }
    });
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { waReturn(); remindBack(); } });
  window.addEventListener('pageshow', () => setTimeout(() => { waReturn(); remindBack(); }, 300));

  /* ---------- follow-up jobs: the admin asks a team member to chase a client for payment ---------- */
  const WA_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21"/><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"/></svg>';
  const nameOf = (id) => S.personName(id) || '(removed)';
  function addDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

  function followBlock(r) {
    const f = r.follow && r.follow.status === 'open' ? r.follow : null, isA = S.isAdmin(), me = st().me;
    if (!f && !isA) return '';
    let h = '<h4>Follow-up</h4>';
    if (f) {
      const late = f.due && f.due < S.today();
      h += '<div class="card fu"><p><b>' + esc(nameOf(f.to)) + '</b> is following up · assigned ' + esc(new Date(f.at).toLocaleDateString()) + '</p>' +
        (f.note ? '<p class="muted">' + esc(f.note) + '</p>' : '') +
        f.updates.slice(-4).map((u) => '<div class="row"><small>' + esc(new Date(u.at).toLocaleDateString()) + ' · ' + esc(nameOf(u.by)) + ' — ' + esc(u.text) + (u.promise ? ' · promised ' + esc(u.promise) : '') + '</small></div>').join('');
      if (isA || f.to === me) {
        h += '<form data-submit="fupdate" data-id="' + r.id + '"><label>Add an update</label><input name="text" placeholder="e.g. Called, will pay on Sunday">' +
          '<div class="two"><div><label>Promised date (optional)</label><input name="promise" type="date"></div><div><label>&nbsp;</label><button class="btn">Save update</button></div></div></form>' +
          '<div class="btnrow"><button class="btn ghost sm" data-act="fu-done" data-id="' + r.id + '">Mark done</button>' + (isA ? '<button class="btn ghost sm" data-act="fu-clear" data-id="' + r.id + '">Remove</button>' : '') + '</div>';
      }
      h += '</div>';
    }
    if (!f && r.follow && r.follow.status === 'done') {
      h += '<div class="card fu"><p class="muted">Last follow-up by <b>' + esc(nameOf(r.follow.to)) + '</b> was marked done.</p>' +
        r.follow.updates.slice(-4).map((u) => '<div class="row"><small>' + esc(new Date(u.at).toLocaleDateString()) + ' · ' + esc(nameOf(u.by)) + ' — ' + esc(u.text) + (u.promise ? ' · promised ' + esc(u.promise) : '') + '</small></div>').join('') + '</div>';
    }
    if (isA) {
      const members = st().team.filter((t) => !t.blocked).map((m) => ({ v: m.id, t: m.name }));
      h += '<form data-submit="followup" data-id="' + r.id + '"><label>' + (f ? 'Reassign follow-up to' : 'Assign follow-up to') + '</label><select name="to">' + opts([{ v: '', t: 'Choose a person…' }].concat(members), f ? f.to : '') + '</select>' +

        '<button class="btn">' + (f ? 'Reassign' : 'Assign follow-up') + '</button></form>';
    }
    return h;
  }
  function fuRow(r, nested) {
    const f = r.follow, late = f.due && f.due < S.today(), last = f.updates[f.updates.length - 1];
    const wa = '<button class="wa" data-act="remind" data-id="' + r.id + '" aria-label="WhatsApp reminder" title="WhatsApp reminder">' + WA_SVG + '</button>';
    return '<div class="' + (nested ? '' : 'card ') + 'row tap rowline fu2" data-act="open-record" data-kind="receivables" data-id="' + r.id + '"><div class="nm2"><b>' + esc(S.contactName(r.contactId)) + '</b><small>' +
      (S.isAdmin() ? esc(nameOf(f.to)) + ' · ' : '') + 'assigned ' + esc(new Date(f.at).toLocaleDateString()) + (last ? ' · ' + esc(last.text) : '') + '</small></div><b class="amt">' + money(S.pendingOf('receivables', r)) + '</b>' + wa + '</div>';
  }
  const fuSorted = () => S.followUps().slice().sort((a, b) => (a.follow.due || '9999').localeCompare(b.follow.due || '9999'));
  function fuCard() {
    const list = fuSorted(); if (!list.length) return '';
    const late = list.filter((r) => r.follow.due && r.follow.due < S.today()).length;
    return '<div class="card"><div class="cardhead"><h3>Follow-ups</h3><b>' + list.length + '</b></div>' +
      list.slice(0, 3).map((r) => fuRow(r, true)).join('') + '<div class="btnrow"><a class="btn ghost sm" href="#followups">View all</a></div></div>';
  }
  /* small banner shown to a team member when the admin has assigned them a new follow-up */
  function noticeHtml() {
    const fresh = S.newFollowUps(); if (!fresh.length) return '';
    const names = fresh.slice(0, 2).map((r) => esc(S.contactName(r.contactId))).join(', ') + (fresh.length > 2 ? ' +' + (fresh.length - 2) : '');
    return '<div class="card notice"><div data-act="fu-open-new" class="tap"><b>' + fresh.length + ' new follow-up' + (fresh.length > 1 ? 's' : '') + ' for you</b><small>' + names + ' · tap to open</small></div><button class="linkbtn" data-act="fu-seen" aria-label="Dismiss">Got it</button></div>';
  }
  views.followups = () => {
    const list = fuSorted();
    return '<div class="card"><p class="muted">' + (S.isAdmin() ? 'Clients your team is chasing for payment. Open one to see updates, reassign or remove it.' : 'Clients the admin asked you to follow up for payment. Open one to log what happened.') + '</p></div>' +
      (list.length ? list.map((r) => fuRow(r, false)).join('') : '<div class="card"><p class="muted">No open follow-ups.</p></div>');
  };

  /* ---------- invoice attached to an expense ---------- */
  let invoice = null;
  function onInvoice(file) {
    const info = $('#exp-info');
    const set = (data, nm) => { nm = nm || file.name; invoice = { data, name: nm }; info.textContent = 'Attached: ' + nm + ' (' + Math.round(data.length / 1024) + ' KB). Pick another file to replace it.'; };
    if (/^image\//.test(file.type) && file.type !== 'image/heic' && file.type !== 'image/heif') return compressImage(file, (data) => {
      invoice = { data, name: file.name, photo: true };
      const prev = $('#exp-prev'); if (prev) { prev.src = data; prev.hidden = false; } const rc = $('#exp-recrop'); if (rc) rc.hidden = false;
      if (info) info.textContent = 'Photo added. It will be saved as a PDF.';
      readReceipt(file);
    });
    Attach.toPdf(file).then((r) => { set(r.data, r.name); if (r.note) toast(r.note); })
      .catch((e) => { $('#exp-file').value = ''; invoice = null; toast(e.message, true); });
  }
  /* ---------- file attached to a receivable or payable ---------- */
  let recAtt = null;
  function onRecordFile(file) {
    const info = $('#rec-info');
    Attach.toPdf(file).then((r) => {
      recAtt = { data: r.data, name: r.name };
      info.textContent = 'Attached: ' + r.name + ' (' + Math.round(r.data.length / 1024) + ' KB). Pick another file to replace it.' + (r.note ? ' ' + r.note : '');
    }).catch((e) => { $('#rec-file').value = ''; recAtt = null; toast(e.message, true); });
  }
  function dataUrlBlob(url) {
    const m = String(url).match(/^data:([^;,]+)[^,]*;base64,(.*)$/); if (!m) return null;
    const bin = atob(m[2]), b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return new Blob([b], { type: m[1] });
  }

  /* ---------- PDF receipt: a small hand-written PDF, no library ---------- */
  function pdfStr(s) { return String(s == null ? '' : s).replace(/[^\x20-\x7E]/g, '?').replace(/([\\()])/g, '\\$1'); }
  function jpegInfo(dataUrl) {
    try {
      const bin = atob(dataUrl.split(',')[1]), b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      let i = 2;
      while (i < b.length - 9) {
        if (b[i] !== 0xFF) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { bytes: b, h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
        i += 2 + ((b[i + 2] << 8) | b[i + 3]);
      }
    } catch (e) { /* not a readable JPEG */ }
    return null;
  }
  function buildPdf(title, subtitle, rows, imgDataUrl, opts) {
    opts = opts || {};
    const ascii = (s) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const img = imgDataUrl && /^data:image\/jpeg/.test(imgDataUrl) ? jpegInfo(imgDataUrl) : null;
    const useImg = !!(img && (img.comps === 3 || img.comps === 1) && img.w > 0 && img.h > 0);
    const T = (x, y, size, font, str, gray) => 'BT /' + font + ' ' + size + ' Tf ' + (gray || 0) + ' g ' + x + ' ' + y + ' Td (' + pdfStr(str) + ') Tj ET\n';
    let c = T(60, 785, 22, 'F2', title) + T(60, 763, 11, 'F1', subtitle, 0.4) + '0.8 G 60 750 m 535 750 l S\n';
    let y = 722;
    rows.forEach((r) => { c += T(60, y, 11, 'F1', r[0], 0.4) + T(210, y, 12, r[2] ? 'F2' : 'F1', r[1]); y -= 28; });
    if (useImg) {
      y -= 8; c += T(60, y, 11, 'F1', opts.label || 'Payment slip', 0.4);
      const sc = Math.min((opts.maxW || 330) / img.w, (y - 40) / img.h, opts.maxW ? 4 : 1), w = Math.round(img.w * sc), h = Math.round(img.h * sc);
      c += 'q ' + w + ' 0 0 ' + h + ' 60 ' + (y - 12 - h) + ' cm /Im1 Do Q\n';
    }
    const parts = [], offs = []; let len = 0;
    const push = (x) => { const u = typeof x === 'string' ? ascii(x) : x; parts.push(u); len += u.length; };
    const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n' + body + '\nendobj\n'); };
    push('%PDF-1.4\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >>' + (useImg ? ' /XObject << /Im1 7 0 R >>' : '') + ' >> /Contents 6 0 R >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    obj(6, '<< /Length ' + c.length + ' >>\nstream\n' + c + 'endstream');
    let n = 6;
    if (useImg) {
      n = 7; offs[7] = len;
      push('7 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h + ' /ColorSpace /' + (img.comps === 1 ? 'DeviceGray' : 'DeviceRGB') + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + img.bytes.length + ' >>\nstream\n');
      push(img.bytes); push('\nendstream\nendobj\n');
    }
    const xref = len;
    push('xref\n0 ' + (n + 1) + '\n0000000000 65535 f \n');
    for (let i = 1; i <= n; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
    push('trailer\n<< /Size ' + (n + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return new Blob(parts, { type: 'application/pdf' });
  }
  function receiptPdf(p) {
    const rec = st()[p.kind].find((x) => x.id === p.recordId) || {};
    const mt = (n) => S.moneyText(n), recv = p.kind === 'receivables';
    const rows = [['Receipt no.', p.no], ['Date', p.date], [recv ? 'Received from' : 'Paid to', S.contactName(p.contactId)], ['Against', rec.doc || '']];
    rows.push(['Method', p.method]);
    if (p.ref) rows.push(['Bank reference', p.ref]);
    if (p.note) rows.push(['Note', p.note]);
    rows.push(['Amount', mt(p.amount), true], ['Balance after', mt(rec.id ? S.pendingOf(p.kind, rec) : 0)]);
    return buildPdf(st().settings.company, recv ? 'Payment receipt' : 'Payment voucher', rows, p.slip);
  }

  /* ---------- read the reference number from a slip photo (OCR runs on the device, offline) ---------- */
  let ocrWorker = null, ocrBusy = false, ocrProgress = () => {};
  function loadScript(src) {
    return new Promise((ok, fail) => {
      if (window.Tesseract) return ok();
      const s = document.createElement('script'); s.src = src; s.onload = ok;
      s.onerror = () => fail(new Error('The reading engine is missing.')); document.head.appendChild(s);
    });
  }
  async function getOcr() {
    await loadScript('vendor/tesseract/tesseract.min.js');
    if (!ocrWorker) {
      const abs = (p) => new URL(p, location.href).href;
      ocrWorker = await window.Tesseract.createWorker('eng', 1, {
        workerPath: abs('vendor/tesseract/worker.min.js'),
        corePath: abs('vendor/tesseract/tesseract-core-lstm.wasm.js'),
        langPath: abs('vendor/tesseract/lang'),
        gzip: false,
        cacheMethod: 'none',
        logger: (m) => { if (m.status === 'recognizing text') ocrProgress(Math.round(m.progress * 100)); }
      });
    }
    return ocrWorker;
  }
  function scaledCanvas(file) {
    return new Promise((ok, fail) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const sc = Math.min(1, 1800 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); ok(c);
      };
      img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('Could not open the image.')); };
      img.src = url;
    });
  }
  /* Finds the transfer reference in the recognised text. `sure` is false when it is only a best guess. */
  function findReference(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const digitsIn = (t) => (t.match(/\d/g) || []).length;
    const clean = (t) => {
      t = t.replace(/[^A-Za-z0-9\-\/]/g, '');
      if (t.length && digitsIn(t) / t.length > 0.7) t = t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
      return t;
    };
    const good = (t) => t.length >= 6 && t.length <= 32 && digitsIn(t) >= 4;
    const filler = /^(no|no\.|number|id|ref|ref\.|#|:|-|reference|transaction|trx|txn)$/i;
    const kw = /(reference|ref\b|transaction|trx|txn|trace|utr|rrn|receipt|مرجع|عملية)/i;
    const pick = (s) => { for (const raw of s.split(/\s+/)) { if (!raw || filler.test(raw.replace(/[:#]/g, ''))) continue; const t = clean(raw); if (good(t)) return t; } return null; };
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(kw); if (!m) continue;
      const v = pick(lines[i].slice(m.index + m[0].length)) || (lines[i + 1] ? pick(lines[i + 1]) : null);
      if (v) return { value: v, sure: true };
    }
    const runs = [];
    String(text || '').replace(/(^|[^A-Za-z0-9])(\d{10,16})(?![A-Za-z0-9])/g, (all, pre, run) => { runs.push(run); return all; });
    runs.sort((a, b) => b.length - a.length);
    return runs.length ? { value: runs[0], sure: false } : null;
  }
  /* Reads a receipt photo for a new expense: fills the amount, the date and the printed number. Runs on the phone, offline. */
  async function readReceipt(file) {
    const info = () => $('#exp-info'), field = (n) => document.querySelector('#modal [name="' + n + '"]');
    const say = (t) => { const i = info(); if (i) i.textContent = t; };
    if (!info() || !field('amount') || ocrBusy) return;
    ocrBusy = true;
    try {
      say('Reading the receipt…'); ocrProgress = (p) => say('Reading the receipt… ' + p + '%');
      const worker = await getOcr();
      const { data } = await worker.recognize(await scaledCanvas(file));
      if (!field('amount')) return; /* the form was closed meanwhile */
      const amt = Scan.findAmount(data.text), day = Scan.findDate(data.text, S.today()), no = Scan.findDocNo(data.text), said = [];
      if (amt && !Number(field('amount').value)) { field('amount').value = amt.value.toFixed(2); said.push('amount ' + amt.value.toFixed(2) + (amt.sure ? '' : ' (best guess)')); }
      if (day && field('date').value === S.today()) { field('date').value = day; said.push('date ' + day); }
      if (no && !field('ref').value.trim()) { field('ref').value = no; said.push('receipt no. ' + no); }
      say(said.length ? 'Read from the photo: ' + said.join(', ') + '. Please check it, then tap Save.' : 'The photo is attached, but the amount could not be read. Please type it.');
    } catch (e) {
      ocrWorker = null;
      say('The photo is attached, but it could not be read automatically. Please type the amount.');
    } finally { ocrBusy = false; }
  }
  async function readSlip(file) {
    const info = () => $('#slip-info'), ref = () => document.querySelector('[name="ref"]');
    const say = (t, html) => { const i = info(); if (i) { if (html) i.innerHTML = t; else i.textContent = t; } };
    if (!info() || !ref() || ocrBusy) return;
    ocrBusy = true;
    const keep = info().textContent;
    try {
      say('Reading the slip…'); ocrProgress = (p) => say('Reading the slip… ' + p + '%');
      const worker = await getOcr();
      const canvas = await scaledCanvas(file);
      const { data } = await worker.recognize(canvas);
      if (!ref()) return;
      const found = findReference(data.text);
      if (!found) return say(keep + ' No reference number found on the slip. Please type it in.');
      const input = ref();
      if (!input.value.trim()) {
        input.value = found.value;
        say((found.sure ? 'Reference read from the slip: ' : 'Best guess from the slip: ') + found.value + '. Please check it is correct.');
      } else if (input.value.trim() !== found.value) {
        say('The slip seems to say <b>' + esc(found.value) + '</b>. <button type="button" class="linkbtn" data-act="use-ref" data-val="' + esc(found.value) + '">Use it</button>', true);
      } else say('The slip matches the reference you typed.');
    } catch (e) {
      ocrWorker = null;
      say(keep + ' Could not read the slip automatically. Please type the reference.');
    } finally { ocrBusy = false; }
  }

  const actions = {
    close: closeModal,
    voice: async (el) => {
      if (Voice.busy) { Voice.stop(); return; }
      el.classList.add('on'); toast('Listening… say a name');
      try { const t = await Voice.listen(I18n.lang); if (!t) toast('I did not hear anything. Try again.', true); else { views._q = t; render(true); toast('Searching: ' + t); } }
      catch (e) { toast(e.message || 'Voice search did not work.', true); }
      finally { el.classList.remove('on'); }
    },
    'remind-all': () => { const r = remindState(); r.open = false; remindSave(r); remindAllModal(); },
    'remind-mode': (el) => { const r = remindState(); r.mode = el.dataset.m; r.done = []; remindSave(r); remindAllModal(); },
    'remind-one': (el) => remindOne(el.dataset.id),
    'remind-next': () => { const r = remindState(), n = remindGroups(r.mode).find((x) => x.num && !r.done.includes(x.id)); if (n) remindOne(n.id); },
    'free-pin': (el) => { const f = el.closest('form'), i = f && f.querySelector('[name="pin"]'); if (!i) return; const p = S.freePin(Math.max(4, i.value.length || 4)); i.type = 'text'; i.value = p; toast('Free PIN: ' + p + '. Tell the person, then tap Save.'); },
    'fu-seen': () => { S.markFollowSeen(); render(true); },
    'fu-open-new': () => { S.markFollowSeen(); if (location.hash === '#followups') render(true); else location.hash = '#followups'; },
    'fu-done': (el) => { S.completeFollowUp(el.dataset.id); render(true); recordDetail('receivables', el.dataset.id); toast('Follow-up marked done.'); },
    'fu-clear': (el) => { if (!confirm('Remove this follow-up?')) return; S.clearFollowUp(el.dataset.id); render(true); recordDetail('receivables', el.dataset.id); toast('Follow-up removed.'); },
    'view-invoice': (el) => {
      const e = st().expenses.find((x) => x.id === el.dataset.id); if (!e || !e.invoice) return;
      const by = S.personName(e.by);
      const isPdf = !e.invoice.startsWith('data:image/');
      modal('<h3>' + esc(e.category) + ' · ' + money(e.amount) + '</h3><p class="muted">' + esc(e.date) + ' · ' + esc(by) + (e.note ? ' · ' + esc(e.note) : '') + '</p><p>' + chip(e.status) + '</p>' +
        (isPdf ? '<p class="muted">' + esc(e.invoiceName || 'invoice.pdf') + '</p>' : '<img class="slipimg" alt="Invoice" src="' + e.invoice + '">') +
        '<div class="btnrow">' + (isPdf ? '<button class="btn" data-act="open-file" data-k="invoice" data-id="' + e.id + '">Open</button>' : '') + '<button class="btn' + (isPdf ? ' ghost' : '') + '" data-act="save-invoice" data-id="' + e.id + '">Download attachment</button></div>' +
        (S.can('approve_expenses') && e.status === 'pending' ? '<div class="btnrow"><button class="btn" data-act="exp-decide" data-id="' + e.id + '" data-s="approved">Approve</button><button class="btn ghost" data-act="exp-decide" data-id="' + e.id + '" data-s="rejected">Reject</button></div>' : '') +
        '<div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>');
    },
    'exp-decide': (el) => { S.setExpenseStatus(el.dataset.id, el.dataset.s); closeModal(); render(); toast('Expense ' + el.dataset.s + '.'); },
    'save-invoice': (el) => { const e = st().expenses.find((x) => x.id === el.dataset.id); const b = e && dataUrlBlob(e.invoice); if (b) saveFile(e.invoiceName || 'invoice.pdf', b); },
    'view-att': (el) => {
      const r = st()[el.dataset.kind].find((x) => x.id === el.dataset.id); if (!r || !r.attachment) return;
      if (r.attachment.startsWith('data:image/')) modal('<h3>' + esc(r.doc) + '</h3><img class="slipimg" alt="Attachment" src="' + r.attachment + '"><div class="btnrow"><button class="btn" data-act="save-att" data-kind="' + el.dataset.kind + '" data-id="' + r.id + '">Download</button><button class="btn ghost" data-act="open-record" data-kind="' + el.dataset.kind + '" data-id="' + r.id + '">Back</button></div>');
      else modal('<h3>' + esc(r.doc) + '</h3><p class="muted">' + esc(r.attachmentName || 'file') + '</p><div class="btnrow"><button class="btn" data-act="save-att" data-kind="' + el.dataset.kind + '" data-id="' + r.id + '">Download</button><button class="btn ghost" data-act="open-record" data-kind="' + el.dataset.kind + '" data-id="' + r.id + '">Back</button></div>');
    },
    'save-att': (el) => { const r = st()[el.dataset.kind].find((x) => x.id === el.dataset.id); const b = r && dataUrlBlob(r.attachment); if (b) saveFile(r.attachmentName || 'attachment', b); },
    'wa-open': (el) => { try { localStorage.setItem(WA_KEY, JSON.stringify({ p: el.dataset.p, at: Date.now() })); } catch (e) { /* private mode */ } waHelp(el.dataset.p); setTimeout(() => { location.href = 'whatsapp://'; }, 150); },
    'save-slip': (el) => { const p = st().payments.find((x) => x.id === el.dataset.id); const b = p && dataUrlBlob(p.slip); if (b) saveFile(p.slipName || 'slip.pdf', b); },
    'receipt-pdf': (el) => { const p = st().payments.find((x) => x.id === el.dataset.id); if (p) saveFile('receipt-' + p.no + '.pdf', receiptPdf(p)); },
    'use-ref': (el) => { const i = document.querySelector('[name="ref"]'); if (i) { i.value = el.dataset.val; $('#slip-info').textContent = 'Reference set to ' + el.dataset.val + '.'; } },
    'bio-unlock': () => bioUnlock(),
    'exp-recrop': () => { const b = invoice && invoice.data && dataUrlBlob(invoice.data); if (b) cropThen(new File([b], invoice.name || 'photo.jpg', { type: b.type }), onInvoice); },
    'open-lesson': (el) => lessonModal(el.dataset.id),
    'go-help': () => { closeModal(); location.hash = '#help'; },
    'lesson-go': (el) => { closeModal(); location.hash = '#' + el.dataset.to; },
    signout: () => { account.reset(); S.signOut(); showLock(); },
    'toggle-paid': () => { views._paid = !views._paid; render(true); },
    'team-access': (el) => accessDialog(el.dataset.id),
    'team-pin': (el) => pinDialog(el.dataset.id),
    'team-remove': (el) => {
      const m = st().team.find((t) => t.id === el.dataset.id); if (!m) return;
      if (!confirm('Remove ' + m.name + ' from your team? They can no longer sign in. Their old entries stay in your records, still under their name.')) return;
      S.removeMember(m.id); render(); toast(m.name + ' was removed.');
    },
    'team-block': (el) => {
      const m = st().team.find((x) => x.id === el.dataset.id); if (!m) return;
      if (!m.blocked && !confirm('Block ' + m.name + '? They will not be able to sign in.')) return;
      S.setBlocked(m.id, !m.blocked); render(); toast(m.blocked ? m.name + ' is blocked.' : m.name + ' is unblocked.');
    },
    go: (el) => { location.hash = '#' + el.dataset.to; },
    net: () => {
      const t = S.totals();
      modal('<h3>Net position</h3><p class="muted">What clients owe you minus what you owe suppliers.</p>' +
        '<div class="row tap" data-act="go-close" data-to="receivables"><div><b>To collect</b><small>Open receivables</small></div><b class="pos">' + money(t.receivable) + '</b></div>' +
        '<div class="row tap" data-act="go-close" data-to="payables"><div><b>To pay</b><small>Open payables</small></div><b class="neg">−' + money(t.payable) + '</b></div>' +
        '<div class="row"><div><b>Net position</b></div><b class="' + (t.net >= 0 ? 'pos' : 'neg') + '">' + money(t.net) + '</b></div>' +
        '<div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>');
    },
    'go-close': (el) => { closeModal(); location.hash = '#' + el.dataset.to; },
    'pay-all': (el) => payAll(el.dataset.kind),
    'view-slip': (el) => {
      const p = st().payments.find((x) => x.id === el.dataset.id); if (!p || !p.slip) return;
      const isPdf = !p.slip.startsWith('data:image/');
      modal('<h3>Payment slip · ' + esc(p.no) + '</h3>' + (isPdf ? '<p><button class="btn" data-act="save-slip" data-id="' + p.id + '">Download PDF</button></p>' : '<img class="slipimg" alt="Payment slip" src="' + p.slip + '">') + '<div class="btnrow"><button class="btn ghost" data-act="receipt" data-id="' + p.id + '">Back to receipt</button><button class="btn ghost" data-act="close">Close</button></div>');
    },
    'rep-tab': (el) => { views._rep = el.dataset.tab; render(); },
    'rep-csv': (el) => download('ledgerflow-' + el.dataset.kind + '-report-' + S.today() + '.csv', reportCSV(el.dataset.kind), 'text/csv'),
    'new-record': (el) => recordForm(el.dataset.kind),
    'open-record': (el) => { resetSlip(); recordDetail(el.dataset.kind, el.dataset.id); },
    'new-expense': () => { invoice = null; expenseForm(); },
    'new-contact': () => contactForm(null),
    'open-contact': (el) => contactDetail(el.dataset.id),
    'edit-contact': (el) => contactForm(S.contact(el.dataset.id), el.dataset.bk ? { kind: el.dataset.bk, id: el.dataset.bid } : null),
    'exp-status': (el) => guard(() => { S.setExpenseStatus(el.dataset.id, el.dataset.s); render(); }),
    receipt: (el) => receipt(el.dataset.id),
    print: () => { document.body.classList.add('printing'); window.print(); setTimeout(() => document.body.classList.remove('printing'), 500); },
    share: (el) => { const t = el.dataset.text; if (navigator.share) navigator.share({ text: t }).catch(() => {}); else if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Receipt text copied.')); },
    remind: (el) => { const r = st().receivables.find((x) => x.id === el.dataset.id); whatsapp(r.contactId, S.pendingOf('receivables', r), r.doc); },
    'remind-contact': (el) => whatsapp(el.dataset.id, contactBalance(el.dataset.id).rec),

    'server-copy': () => guard(async () => { const j = await Live.serverCopy(); download('ledgerflow-company-copy-' + S.today() + '.json', JSON.stringify(j, null, 1), 'application/json'); toast('Saved.'); }),
    'exp-xlsx': () => guard(() => download('ledgerflow-expenses-' + S.today() + '.xlsx', xlsxIn([{ name: 'Expenses', rows: expenseRows(true) }]))),
    'exp-pdf': () => guard(async () => download('ledgerflow-expenses-' + S.today() + '.pdf', await expensePdf())),
    'att-zip': () => guard(async () => { toast('Preparing the ZIP…'); const z = await attachmentsZip(); await saveFile('ledgerflow-invoices-' + S.today() + '.zip', z.blob); toast(z.count + ' files in the ZIP.'); }),
    'open-file': (el) => { const src = el.dataset.k === 'invoice' ? (st().expenses.find((x) => x.id === el.dataset.id) || {}).invoice : el.dataset.k === 'att' ? (st()[el.dataset.kind].find((x) => x.id === el.dataset.id) || {}).attachment : (st().payments.find((x) => x.id === el.dataset.id) || {}).slip; const b = src && dataUrlBlob(src); if (!b) return; const u = URL.createObjectURL(b); const w = window.open(u, '_blank'); if (!w) location.href = u; setTimeout(() => URL.revokeObjectURL(u), 60000); },
    'excel-all': () => guard(() => download('ledgerflow-all-data-' + S.today() + '.xlsx', excelAll())),
    'rep-pdf': (el) => guard(async () => download('ledgerflow-' + el.dataset.kind + '-report-' + S.today() + '.pdf', await recordPdf(el.dataset.kind))),
    'rep-xlsx': (el) => guard(() => download('ledgerflow-' + el.dataset.kind + '-report-' + S.today() + '.xlsx', xlsxIn([{ name: el.dataset.kind === 'receivables' ? 'Receivables' : 'Payables', rows: sheetOf(el.dataset.kind) }]))),
    backup: () => download('ledgerflow-backup-' + S.today() + '.json', S.exportAll(), 'application/json'),
    sample: () => { if (confirm('Replace ALL data on this device with sample data?')) { S.loadSample(); location.hash = '#home'; showLock(); toast('Sample data loaded. Sign in as Admin with PIN 1234.'); } },
    reset: () => { if (confirm('Erase ALL data on this device? This cannot be undone. Download a backup first.')) { S.reset(); showLock(); toast('All data erased.'); } },
    export: (el) => guard(() => { if (!S.can('export')) throw new Error('You do not have permission to export data.'); download('ledgerflow-' + el.dataset.e + '-' + S.today() + '.xlsx', exportBook([el.dataset.e], attYes)); }),
    'export-all': () => guard(() => { if (!S.can('export')) throw new Error('You do not have permission to export data.'); download('ledgerflow-everything-' + S.today() + '.xlsx', exportBook(Importer.ENTITIES, attYes)); }),
    'export-bundle': () => guard(async () => {
      toast('Preparing the ZIP…'); const { items, pathOf } = collectAttachments();
      const files = [{ name: 'ledgerflow-data.xlsx', data: new Uint8Array(await exportBook(Importer.ENTITIES, (k, o) => pathOf.get(k + ':' + o.id) || '').arrayBuffer()) }];
      for (const x of items) files.push({ name: x.file, data: new Uint8Array(await x.blob.arrayBuffer()) });
      await saveFile('ledgerflow-everything-' + S.today() + '.zip', Xlsx.zipFiles(files)); toast(items.length + ' files in the ZIP.');
    }),
    'live-connect': () => { liveConnectNow(); },
    'live-sync-now': () => { Live.sync().then(() => { render(true); toast(st().live.lastError || 'Synced.', !!st().live.lastError); }); },
    'live-disconnect': () => { if (confirm('Disconnect this device? Its data stays on the phone but stops syncing.')) { Live.disconnect(); render(); toast('Disconnected.'); } },
    'live-code': (el) => { Live.codes(el.dataset.kind).then((r) => codeDialog(el.dataset.kind, r.code, r.expires)).catch((e) => toast(e.message, true)); },
    'live-revoke': (el) => { if (!confirm('Remove this device? It will lose access to the server.')) return; Live.revoke(el.dataset.id).then(() => Live.loadAdmin(true)).then(() => { render(true); toast('Device removed.'); }).catch((e) => toast(e.message, true)); },
    'live-resolve': (el) => { Live.resolve(el.dataset.id, el.dataset.keep).then(() => Live.loadAdmin(true)).then(() => { render(true); toast('Saved.'); }).catch((e) => toast(e.message, true)); },
    'live-clear-rejected': () => { Live.clearRejected(); render(true); },
    'import-go': () => guard(async () => {
      if (!imp) return; const btn = document.querySelector('[data-act="import-go"]'); if (btn) btn.disabled = true;
      const r = await Importer.apply(imp.res, S, Attach.toPdf); imp = null;
      const parts = ['receivables', 'payables', 'payments', 'expenses', 'contacts'].filter((k) => r[k]).map((k) => r[k] + ' ' + I18n.t(IMP_LABEL[k]));
      if (r.updated) parts.push(r.updated + ' ' + I18n.t('updated')); if (r.attached) parts.push(r.attached + ' ' + I18n.t('files attached'));
      toast((parts.join(', ') || I18n.t('Nothing new to import.')) + (r.errors ? ' · ' + r.errors + ' ' + I18n.t('problems') : '')); render();
    })
  };

  const submits = {
    settings: (f) => { S.saveSettings(fd(f)); toast('Settings saved.'); render(); },
    member: (f) => { const d = fd(f); S.addMember(d.name, d.role, d.pin, d.preset); toast('Member added.'); render(); },
    access: (f) => { const data = new FormData(f); S.saveAccess(f.dataset.id, data.get('role'), data.getAll('perm')); closeModal(); render(); toast('Access saved.'); },
    setpin: (f) => { S.setPin(f.dataset.id, fd(f).pin); closeModal(); render(); toast('PIN saved.'); },
    followup: (f) => {
      const d = fd(f); if (!d.to) throw new Error('Choose who will follow up.');
      S.assignFollowUp(f.dataset.id, d.to); render(true); recordDetail('receivables', f.dataset.id); toast('Follow-up assigned to ' + nameOf(d.to) + '.');
    },
    fupdate: (f) => { const d = fd(f); S.addFollowUpUpdate(f.dataset.id, d.text, d.promise); render(true); recordDetail('receivables', f.dataset.id); toast('Update saved.'); },
    mypin: (f) => { const d = fd(f); S.changeOwnPin(d.cur, d.pin); f.reset(); toast('Your PIN was changed.'); },
    contact: (f) => {
      const d = fd(f);
      if (d.phone && d.phone.trim() && !Scan.waNumber(d.phone, st().settings.countryCode)) throw new Error('That phone number does not look right. Write it like 0501234567 or +966501234567.');
      S.saveContact(d); closeModal(); render(true); if (d.backId) recordDetail(d.backKind, d.backId); toast('Contact saved.');
    },
    record: (f) => {
      const d = fd(f);
      if (!(Number(d.total) > 0)) throw new Error('Total must be greater than zero.');
      if (d.contactId === '__new__') {
        const c = S.saveContact({ name: d.newName, phone: d.newPhone, type: KINDS[f.dataset.kind].type });
        d.contactId = c.id;
      }
      delete d.recfile; if (recAtt) { d.attachment = recAtt.data; d.attachmentName = recAtt.name; }
      S.addRecord(f.dataset.kind, d); recAtt = null; closeModal(); render(); toast('Saved.');
    },
    expense: async (f) => {
      const d = fd(f); delete d.invfile;
      if (!(Number(d.amount) > 0)) throw new Error('Type the amount, or take a photo of the receipt.');
      const btn = f.querySelector('button:not([type])'); if (btn) btn.disabled = true;
      try {
        if (invoice && invoice.photo) { /* turn the photo into a PDF voucher with the final amount, date and number */
          const no = S.nextExpenseNo();
          const rows = [['Expense no.', no], ['Date', d.date || S.today()], ['Category', d.category || ''], ['Amount', S.moneyText(Number(d.amount)), true]];
          if (d.ref) rows.push(['Receipt no.', d.ref]);
          if (d.note) rows.push(['Note', d.note]);
          rows.push(['Entered by', nameOf(st().me)]);
          const blob = buildPdf(st().settings.company, 'Expense voucher', rows, invoice.data, { label: 'Receipt photo', maxW: 475 });
          d.invoice = await new Promise((ok, no2) => { const rd = new FileReader(); rd.onload = () => ok(String(rd.result)); rd.onerror = () => no2(new Error('Could not make the PDF.')); rd.readAsDataURL(blob); });
          d.invoiceName = no + '.pdf';
        } else if (invoice) { d.invoice = invoice.data; d.invoiceName = invoice.name; }
        const e = S.addExpense(d); invoice = null; closeModal(); render();
        toast(e.status === 'pending' ? 'Sent to the admin for approval.' : 'Expense saved.');
      } finally { if (btn) btn.disabled = false; }
    },
    payment: (f) => { const d = fd(f); delete d.slipfile; if (slip) { d.slip = slip.data; d.slipName = slip.name; } const p = S.addPayment(f.dataset.kind, f.dataset.id, d); resetSlip(); render(); receipt(p.id); toast('Payment recorded.'); }
  };

  document.addEventListener('keydown', (e) => {
    if (!lockOpen() || !$('#lock .pad')) return;
    if (/^\d$/.test(e.key)) pressKey(e.key); else if (e.key === 'Backspace') pressKey('⌫'); else if (e.key === 'Enter') pressKey('OK');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (S.signedIn() && hiddenAt && Date.now() - hiddenAt > 60000 && Keep.relock(Bio.enabled())) { S.signOut(); bioAuto = true; showLock(); }
  });
  document.addEventListener('click', (e) => {
    const kb = e.target.closest('[data-key]');
    if (kb) { pressKey(kb.dataset.key); return; }
    if (e.target.id === 'modal') return closeModal();
    const el = e.target.closest('[data-act]');
    if (el && actions[el.dataset.act]) { e.preventDefault(); guard(() => actions[el.dataset.act](el)); }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-submit]'); if (!f) return;
    e.preventDefault(); guard(() => submits[f.dataset.submit](f));
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'search') { views._q = e.target.value; const pos = e.target.selectionStart; render(true); const s = $('#search'); if (s) { s.focus(); s.setSelectionRange(pos, pos); } }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'lock-user') { lockPick = e.target.value; lockPin = ''; drawLock(); }
    if (e.target.id === 'rec-contact') { $('#newc-box').hidden = e.target.value !== '__new__'; }
    if (e.target.id === 'acc-role') { document.querySelectorAll('#acc-perms input').forEach((i) => { i.disabled = e.target.value === 'admin'; if (e.target.value === 'admin') i.checked = true; }); }
    if (e.target.id === 'acc-preset' && e.target.value) { const set = S.PRESETS[e.target.value].perm; document.querySelectorAll('#acc-perms input').forEach((i) => { i.checked = set.includes(i.value); }); }
    if (e.target.dataset && e.target.dataset.assignId) { guard(() => { S.assign(e.target.dataset.assignKind, e.target.dataset.assignId, e.target.value); toast('Assigned.'); }); }
    if (e.target.id === 'assign-new') { st().settings.assignNew = e.target.value; S.save(); toast('Saved.'); }
    if (e.target.id === 'pay-method') { $('#bank-box').hidden = e.target.value !== 'Bank'; }
    if (/^exp-(file|cam|lib)$/.test(e.target.id)) { const inp = e.target; if (inp.files[0]) cropThen(inp.files[0], onInvoice, inp); else invoice = null; }
    if (/^rec-(file|cam|lib)$/.test(e.target.id)) { const inp = e.target; if (inp.files[0]) cropThen(inp.files[0], onRecordFile, inp); else recAtt = null; }
    if (/^slip-(file|cam|lib)$/.test(e.target.id)) { const inp = e.target; if (inp.files[0]) cropThen(inp.files[0], onSlip, inp); else { resetSlip(); } }
    if (e.target.id === 'imp-file' && e.target.files.length) onImportFiles([...e.target.files]);
    if (e.target.id === 'restore-file' && e.target.files[0]) {
      const rd = new FileReader();
      rd.onload = () => guard(() => { if (confirm('Replace all data on this device with this backup?')) { S.importAll(String(rd.result)); showLock(); toast('Backup restored. Sign in again.'); } });
      rd.readAsText(e.target.files[0]);
    }
  });

  /* ---------- router ---------- */
  const TITLES = { home: 'Dashboard', receivables: 'Receivables', payables: 'Payables', expenses: 'Expenses', more: 'More', contacts: 'Contacts', reports: 'Reports', sync: 'Sync Center', live: 'Live Sync', settings: 'Settings', help: 'Help library', team: 'Team & access', assign: 'Assign records', followups: 'Follow-ups' };
  const TABS = ['home', 'receivables', 'payables', 'expenses', 'more'];
  const route = () => { const r = location.hash.replace('#', '') || 'home'; return views[r] ? r : 'home'; };

  /* under the title: the company, and whether everything on this phone is safely on the server */
  function paintStatus() {
    const c = $('#company'); if (!c || !S.signedIn()) return;
    c.textContent = st().settings.company;
    const t = Live.status(); if (t.state === 'local') return;
    const sp = document.createElement('span'); sp.className = 'syncs ' + t.state;
    sp.textContent = t.state === 'saved' ? '✓ Saved on the server' : t.state === 'waiting' || t.state === 'syncing' ? '⏳ Saving… ' + t.n + ' waiting' : t.n ? '⚠ ' + t.n + ' not sent yet' : '⚠ Not connected';
    c.append(' · ', sp);
  }
  function render(keepQuery) {
    if (!S.signedIn()) return;
    const r = route();
    if (!allowed(r)) { location.hash = '#home'; return; }
    if (!keepQuery && render._last !== r) views._q = '';
    render._last = r;
    $('#title').textContent = TITLES[r];
    $('#who').textContent = S.user().name;
    paintStatus();
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === r || (a.dataset.tab === 'more' && !TABS.includes(r))));
    document.querySelectorAll('.tabs a').forEach((a) => { const t = a.dataset.tab; a.style.display = (t === 'home' || t === 'more' || allowed(t)) ? '' : 'none'; });
    $('#back').style.visibility = r === 'home' ? 'hidden' : 'visible';
    $('#view').innerHTML = noticeHtml() + views[r]();
    if (r === 'followups') { S.markFollowSeen(); }
    if (r === 'live' && st().live.token && st().live.role === 'admin') {
      Live.loadAdmin().then((c) => { if (c && c !== render._seen && route() === 'live') { render._seen = c; render(true); } });
    }
    if (!keepQuery) window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => render());
  $('#back').addEventListener('click', () => { location.hash = '#home'; });
  $('#langbtn').addEventListener('click', () => modal('<h3>Language</h3>' + I18n.picker()));
  $('#who').addEventListener('click', () => { if (S.signedIn() && confirm('Sign out ' + S.user().name + '?')) { S.signOut(); showLock(); } });

  /* Android hardware back key: close a dialog first, then go home, then leave the app */
  const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (capApp && capApp.addListener) {
    capApp.addListener('backButton', () => {
      if (lockOpen()) capApp.exitApp();
      else if ($('#modal').classList.contains('open')) closeModal();
      else if (route() !== 'home') location.hash = '#home';
      else capApp.exitApp();
    });
  }
  Live.onChange((info) => {
    paintStatus();
    if (info.syncing || info.queued) return;
    if (info.expired) return account.expired();
    if (!S.signedIn()) { if (lockOpen()) { if (info.pulled) drawLock(); } else showLock(); return; }
    if (!(info.pulled || info.pushed || info.error || info.disconnected)) return;
    const a = document.activeElement;
    if (!(a && $('#view').contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName))) render(true);
    if (info.newFollow) toast('New follow-up assigned to you.');
  });
  /* ---------- files shared to the app from WhatsApp (Share -> LedgerFlow) ---------- */
  let shared = [];
  async function takeShared() {
    if (!/[?&]shared=/.test(location.search) || !window.caches) return;
    history.replaceState(null, '', location.pathname + location.hash);
    try {
      const c = await caches.open('ledgerflow-share'), keys = await c.keys(); shared = [];
      for (const k of keys) { const r = await c.match(k); const b = await r.blob(); shared.push(new File([b], decodeURIComponent(r.headers.get('X-Name') || 'file'), { type: b.type })); await c.delete(k); }
    } catch (e) { shared = []; }
    if (shared.length) offerShared();
  }
  function offerShared() {
    modal('<h3>' + shared.length + ' file' + (shared.length > 1 ? 's' : '') + ' received</h3><p class="muted">' + shared.map((f) => esc(f.name)).join('<br>') + '</p>' +
      '<p>What do you want to do with ' + (shared.length > 1 ? 'the first file' : 'it') + '?</p>' +
      '<div class="btnrow"><button class="btn" data-act="shared-expense">Add as an expense</button><button class="btn" data-act="shared-slip">Payment slip</button><button class="btn" data-act="shared-receivable">New receivable</button><button class="btn" data-act="shared-payable">New payable</button><button class="btn ghost" data-act="shared-pdf">Save as PDF</button></div>' +
      '<div class="btnrow"><button class="btn ghost" data-act="close">Cancel</button></div>');
  }
  actions['shared-expense'] = () => { const f = shared[0]; expenseForm(); if (f) cropThen(f, onInvoice); };
  actions['shared-slip'] = () => {
    const rows = [];
    ['receivables', 'payables'].forEach((kind) => S.visible(kind).filter((r) => S.pendingOf(kind, r) > 0).forEach((r) => rows.push('<div class="row tap" data-act="shared-slip-pick" data-kind="' + kind + '" data-id="' + r.id + '"><div><b>' + esc(S.contactName(r.contactId)) + '</b><small>' + esc(r.doc) + ' · ' + (kind === 'receivables' ? 'receivable' : 'payable') + '</small></div><b>' + money(S.pendingOf(kind, r)) + '</b></div>')));
    modal('<h3>Attach slip to which record?</h3>' + (rows.length ? rows.join('') : '<p class="muted">No open receivables or payables.</p>') + '<div class="btnrow"><button class="btn ghost" data-act="close">Cancel</button></div>');
  };
  actions['shared-slip-pick'] = (el) => { const f = shared[0]; recordDetail(el.dataset.kind, el.dataset.id); if (f && $('#slip-file')) cropThen(f, onSlip); };
  actions['shared-receivable'] = () => { const f = shared[0]; recordForm('receivables'); if (f) cropThen(f, onRecordFile); };
  actions['shared-payable'] = () => { const f = shared[0]; recordForm('payables'); if (f) cropThen(f, onRecordFile); };
  actions['shared-pdf'] = () => {
    const f = shared[0]; if (!f) return;
    Attach.toPdf(f).then((r) => { const b = dataUrlBlob(r.data); if (b) saveFile(r.name, b); if (r.note) toast(r.note); }).catch((e) => toast(e.message, true));
  };
  account.install(actions, submits);
  /* a stored company sign-in: forget it (one-time login), open straight in (kept), ask for the face, or show the PIN pad */
  (function startupLogin() {
    const how = Keep.startup(!!st().live.token, Bio.enabled());
    if (how === 'forget') Live.forgetSession().then(() => { if (!S.signedIn()) showLock(); });
    else if (how === 'resume') S.resume(st().me);
    else if (how === 'face') bioAuto = true;
  })();
  Library.legacyStart(['contacts', 'receivables', 'payables', 'expenses'].some((c) => st()[c].length)); Library.firstRun();
  if (S.signedIn()) { render(); setTimeout(announce, 1500); } else showLock();
  /* a file with everything on this phone, saved before the phone's records are replaced or lost */
  Live.onSafety((json, why) => saveFile('ledgerflow-phone-backup-' + S.today() + '-' + why + '.json', new Blob([json], { type: 'application/json' })));
  window.addEventListener('beforeunload', (e) => { if (Live.status().n) { e.preventDefault(); e.returnValue = ''; } });
  Live.start();
  if (/[?&]shared=/.test(location.search)) { const t = setInterval(() => { if (S.signedIn() && !lockOpen()) { clearInterval(t); takeShared(); } }, 400); setTimeout(() => clearInterval(t), 120000); }

})();
