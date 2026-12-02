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
  function modal(html) { $('#modal-body').innerHTML = html; $('#modal').classList.add('open'); }
  function closeModal() { $('#modal').classList.remove('open'); $('#modal-body').innerHTML = ''; }
  const chip = (s) => '<span class="chip ' + s + '">' + s + '</span>';
  const opts = (list, sel) => list.map((o) => '<option value="' + esc(o.v) + '"' + (o.v === sel ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('');
  const contactOpts = (type, sel) => opts([{ v: '', t: 'Select…' }].concat(st().contacts.filter((c) => !type || c.type === type).map((c) => ({ v: c.id, t: c.name }))), sel);
  const memberOpts = (sel) => opts(st().team.map((m) => ({ v: m.id, t: m.name })), sel);
  const fd = (form) => Object.fromEntries(new FormData(form).entries());
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  function guard(fn) { try { fn(); } catch (e) { toast(e.message || String(e), true); } }
  function bars(obj, fmt) {
    const keys = Object.keys(obj); const max = Math.max(1, ...keys.map((k) => obj[k]));
    if (!keys.length) return '<p class="muted">No data yet.</p>';
    return keys.map((k) => '<div class="bar"><span>' + esc(k) + '</span><div class="track"><i style="width:' + Math.round((obj[k] / max) * 100) + '%"></i></div><b>' + (fmt ? fmt(obj[k]) : money(obj[k])) + '</b></div>').join('');
  }

  /* ---------- views ---------- */
  const views = {};

  views.home = () => {
    const t = S.totals();
    const recent = st().payments.slice(-5).reverse();
    return `
      <div class="grid4">
        <div class="card stat"><small>Total receivable</small><b class="pos">${money(t.receivable)}</b></div>
        <div class="card stat"><small>Total payable</small><b class="neg">${money(t.payable)}</b></div>
        <div class="card stat"><small>Net position</small><b class="${t.net >= 0 ? 'pos' : 'neg'}">${money(t.net)}</b></div>
        <div class="card stat"><small>Expenses this month</small><b>${money(t.expenses)}</b></div>
      </div>
      <div class="card"><h3>Receivable aging</h3>${bars(S.aging('receivables'))}</div>
      <div class="card"><h3>Payable aging</h3>${bars(S.aging('payables'))}</div>
      <div class="card"><h3>Recent payments</h3>${recent.length ? recent.map((p) => `<div class="row"><div><b>${esc(S.contactName(p.contactId))}</b><small>${esc(p.no)} · ${esc(p.date)} · ${esc(p.method)}</small></div><b class="${p.kind === 'receivables' ? 'pos' : 'neg'}">${p.kind === 'receivables' ? '+' : '−'}${money(p.amount)}</b></div>`).join('') : '<p class="muted">No payments recorded yet.</p>'}</div>
      ${!st().contacts.length ? '<div class="card tip"><b>Start here:</b> add a contact, then create a receivable or payable. Tap <b>More → Sync Center</b> to import from Excel/CSV.</div>' : ''}`;
  };

  function recordList(kind) {
    const K = KINDS[kind]; const q = (views._q || '').toLowerCase();
    const list = S.visible(kind).filter((r) => !q || (r.doc + ' ' + S.contactName(r.contactId)).toLowerCase().includes(q)).slice().reverse();
    return `
      <div class="toolbar"><input id="search" placeholder="Search ${K.title.toLowerCase()}…" value="${esc(views._q || '')}"><button class="btn" data-act="new-record" data-kind="${kind}">+ New</button></div>
      ${list.length ? list.map((r) => { const s = S.statusOf(kind, r); return `
        <div class="card row tap" data-act="open-record" data-kind="${kind}" data-id="${r.id}">
          <div><b>${esc(S.contactName(r.contactId))}</b><small>${esc(r.doc)} · due ${esc(r.due)}</small></div>
          <div class="right"><b>${money(S.pendingOf(kind, r))}</b><small>of ${money(r.total)}</small>${chip(s)}</div>
        </div>`; }).join('') : `<div class="card"><p class="muted">No ${K.title.toLowerCase()} yet. Tap <b>+ New</b>.</p></div>`}`;
  }
  views.receivables = () => recordList('receivables');
  views.payables = () => recordList('payables');

  views.expenses = () => {
    const list = S.visibleExpenses().slice().reverse();
    return `
      <div class="toolbar"><span class="muted">${S.isAdmin() ? 'All team expenses' : 'Your expenses'}</span><button class="btn" data-act="new-expense">+ Add expense</button></div>
      ${list.length ? list.map((e) => `
        <div class="card row">
          <div><b>${esc(e.category)}</b><small>${esc(e.date)} · ${esc((st().team.find((t) => t.id === e.by) || {}).name || e.by)}${e.note ? ' · ' + esc(e.note) : ''}</small></div>
          <div class="right"><b>${money(e.amount)}</b>${chip(e.status)}
            ${S.isAdmin() && e.status === 'pending' ? `<div class="mini"><button class="btn sm" data-act="exp-status" data-id="${e.id}" data-s="approved">Approve</button><button class="btn sm ghost" data-act="exp-status" data-id="${e.id}" data-s="rejected">Reject</button></div>` : ''}
          </div>
        </div>`).join('') : '<div class="card"><p class="muted">No expenses yet.</p></div>'}`;
  };

  views.contacts = () => {
    const q = (views._q || '').toLowerCase();
    const list = st().contacts.filter((c) => !q || c.name.toLowerCase().includes(q));
    return `
      <div class="toolbar"><input id="search" placeholder="Search contacts…" value="${esc(views._q || '')}"><button class="btn" data-act="new-contact">+ New</button></div>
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

  views.reports = () => {
    const tr = S.monthlyTrend(6); const max = Math.max(1, ...tr.map((m) => Math.max(m.expenses, m.received, m.paid)));
    return `
      <div class="card"><h3>Receivable aging</h3>${bars(S.aging('receivables'))}</div>
      <div class="card"><h3>Payable aging</h3>${bars(S.aging('payables'))}</div>
      <div class="card"><h3>Receivables vs payables</h3>${bars({ Receivable: S.totals().receivable, Payable: S.totals().payable })}</div>
      <div class="card"><h3>Expenses by category</h3>${bars(S.expenseBy('category'))}</div>
      ${S.isAdmin() ? `<div class="card"><h3>Expenses by member</h3>${bars(S.expenseBy('by'))}</div>` : ''}
      <div class="card"><h3>Monthly trend</h3>
        <div class="trend">${tr.map((m) => `<div class="col"><div class="stack">
          <i class="g" style="height:${Math.round((m.received / max) * 100)}%" title="Received"></i>
          <i class="r" style="height:${Math.round((m.paid / max) * 100)}%" title="Paid"></i>
          <i class="y" style="height:${Math.round((m.expenses / max) * 100)}%" title="Expenses"></i></div><small>${m.key.slice(5)}</small></div>`).join('')}</div>
        <p class="legend"><span class="dot g"></span>Received <span class="dot r"></span>Paid <span class="dot y"></span>Expenses</p>
      </div>`;
  };

  views.sync = () => {
    const b = st().batches;
    return `
      <div class="card"><h3>Import from Excel / CSV</h3>
        <p class="muted">Export a CSV from your desktop accounting software (in Excel: Save As → CSV). Map the columns once; every row is checked and shown for review before anything changes.</p>
        <label>What are you importing?</label>
        <select id="imp-entity">${opts(Object.keys(Sync.ENTITIES).map((k) => ({ v: k, t: Sync.ENTITIES[k].label })))}</select>
        <label>CSV file</label><input type="file" id="imp-file" accept=".csv,text/csv">
        <div id="imp-area"></div>
      </div>
      <div class="card"><h3>Export for desktop software</h3>
        <p class="muted">Writes a CSV with UTF-8 BOM and Windows line endings so Excel opens it cleanly. Uses your saved import column names when available.</p>
        <div class="btnrow">${Object.keys(Sync.ENTITIES).map((k) => `<button class="btn ghost" data-act="export" data-e="${k}">${Sync.ENTITIES[k].label}</button>`).join('')}</div>
      </div>
      <div class="card"><h3>Import history</h3>${b.length ? b.map((x) => `<div class="row"><div><b>${esc(Sync.ENTITIES[x.entity].label)}</b><small>${new Date(x.at).toLocaleString()} · ${esc(x.file)}</small></div><small class="right">${x.counts.NEW} new · ${x.counts.UPDATE} upd · ${x.counts.SKIP} skip · ${x.counts.ERROR} err</small></div>`).join('') : '<p class="muted">No imports yet.</p>'}</div>`;
  };

  views.live = () => `
    <div class="card"><h3>Live Sync</h3>
      <p class="muted">Live Sync links this app to your office accounting database through a connector installed on an always-on office PC. It needs a LedgerFlow sync server, which is <b>not part of this standalone app build</b>. Until that server exists, use <b>Sync Center</b> (Excel/CSV).</p>
      <label>Sync server URL (for later)</label>
      <input id="live-url" placeholder="https://your-server.example.com" value="${esc(st().live.serverUrl)}">
      <div class="btnrow"><button class="btn" data-act="live-save">Save</button></div>
    </div>
    <div class="card"><h3>Rules the bridge will follow</h3>
      <ul class="list"><li>A stable external ID on both sides</li><li>Payments are append-only and tied to a specific invoice</li><li>One owner per record type</li><li>Conflicts are shown for an admin to decide — nothing is overwritten silently</li><li>Take a full database backup before the first live run</li></ul>
    </div>`;

  views.settings = () => {
    const s = st().settings;
    return `
      <div class="card"><h3>Company</h3>
        <form data-submit="settings">
          <label>Company name</label><input name="company" value="${esc(s.company)}">
          <div class="two"><div><label>Currency (SAR shows the riyal sign)</label><input name="currency" value="${esc(s.currency)}"></div>
          <div><label>Invoice prefix</label><input name="invoicePrefix" value="${esc(s.invoicePrefix)}"></div></div>
          <label>Bill prefix</label><input name="billPrefix" value="${esc(s.billPrefix)}">
          <button class="btn">Save settings</button>
        </form></div>
      <div class="card"><h3>Team</h3>
        <p class="muted">Signed in as <b>${esc(S.user().name)}</b> (${S.user().role}). Team members see only their own expenses and records assigned to them. This app keeps data on this device; the user switcher is a convenience, not a security lock.</p>
        ${st().team.map((m) => `<div class="row"><div><b>${esc(m.name)}</b><small>${m.role}</small></div>${m.id === st().me ? '<span class="chip paid">current</span>' : `<button class="btn sm ghost" data-act="switch-user" data-id="${m.id}">Switch</button>`}</div>`).join('')}
        ${S.isAdmin() ? `<form data-submit="member" class="inline"><input name="name" placeholder="New member name"><select name="role"><option value="member">Member</option><option value="admin">Admin</option></select><button class="btn">Add</button></form>` : ''}
      </div>
      <div class="card"><h3>Backup &amp; restore</h3>
        <p class="muted">All data lives on this device. Take a backup regularly.</p>
        <div class="btnrow"><button class="btn" data-act="backup">Download backup</button><label class="btn ghost filebtn">Restore<input type="file" id="restore-file" accept=".json,application/json" hidden></label></div>
      </div>
      <div class="card"><h3>Activity</h3>${st().activity.slice(0, 15).map((a) => `<div class="row"><small>${new Date(a.at).toLocaleString()} — ${esc(a.text)}</small></div>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>
      <div class="card"><h3>Try the app</h3><p class="muted">Fill the app with example contacts, invoices, bills, payments and expenses. This replaces everything on this device.</p><button class="btn ghost" data-act="sample">Load sample data</button></div>
      <div class="card"><button class="btn danger" data-act="reset">Erase all data on this device</button></div>`;
  };

  views.more = () => `
    <div class="menu">
      ${[['contacts', '👥', 'Contacts'], ['reports', '📊', 'Reports'], ['sync', '🔄', 'Sync Center'], ['live', '🔌', 'Live Sync'], ['settings', '⚙️', 'Settings']].map(([r, i, t]) => `<a class="card tile" href="#${r}"><span>${i}</span>${t}</a>`).join('')}
    </div>`;

  /* ---------- modals / forms ---------- */
  function recordForm(kind) {
    const K = KINDS[kind];
    modal(`<h3>New ${K.one}</h3><form data-submit="record" data-kind="${kind}">
      <label>${K.who}</label><select name="contactId">${contactOpts(K.type)}</select>
      <div class="two"><div><label>Total amount</label><input name="total" type="number" step="0.01" min="0" inputmode="decimal"></div>
      <div><label>${kind === 'receivables' ? 'Invoice' : 'Bill'} no. (optional)</label><input name="doc" placeholder="auto"></div></div>
      <div class="two"><div><label>Date</label><input name="date" type="date" value="${S.today()}"></div><div><label>Due date</label><input name="due" type="date" value="${S.today()}"></div></div>
      ${S.isAdmin() ? `<label>Assigned to</label><select name="assignee">${memberOpts('admin')}</select>` : ''}
      <label>Note</label><input name="note">
      <div class="btnrow"><button class="btn">Save</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>
      ${!st().contacts.some((c) => c.type === K.type) ? `<p class="muted">No ${K.who.toLowerCase()}s yet — add one under More → Contacts first.</p>` : ''}`);
  }

  function recordDetail(kind, id) {
    const r = st()[kind].find((x) => x.id === id); if (!r) return;
    const pays = st().payments.filter((p) => p.kind === kind && p.recordId === id);
    const pend = S.pendingOf(kind, r); const s = S.statusOf(kind, r);
    modal(`<h3>${esc(r.doc)} ${chip(s)}</h3>
      <p><b>${esc(S.contactName(r.contactId))}</b><br><small class="muted">Date ${esc(r.date)} · Due ${esc(r.due)}${r.note ? ' · ' + esc(r.note) : ''}</small></p>
      <div class="grid3"><div class="card stat"><small>Total</small><b>${money(r.total)}</b></div><div class="card stat"><small>Paid</small><b>${money(S.paidOf(kind, id))}</b></div><div class="card stat"><small>Pending</small><b class="${pend > 0 ? 'neg' : 'pos'}">${money(pend)}</b></div></div>
      ${kind === 'receivables' && pend > 0 ? `<div class="btnrow"><button class="btn ghost" data-act="remind" data-id="${id}">WhatsApp reminder</button></div>` : ''}
      <h4>Payments</h4>${pays.length ? pays.map((p) => `<div class="row"><div><b>${money(p.amount)}</b><small>${esc(p.no)} · ${esc(p.date)} · ${esc(p.method)}</small></div><button class="btn sm ghost" data-act="receipt" data-id="${p.id}">Receipt</button></div>`).join('') : '<p class="muted">No payments yet.</p>'}
      ${pend > 0 ? `<h4>${kind === 'receivables' ? 'Record payment received' : 'Record payment made'}</h4>
      <form data-submit="payment" data-kind="${kind}" data-id="${id}">
        <div class="two"><div><label>Amount</label><input name="amount" type="number" step="0.01" min="0" inputmode="decimal" value="${pend}"></div>
        <div><label>Date</label><input name="date" type="date" value="${S.today()}"></div></div>
        <div class="two"><div><label>Method</label><select name="method">${opts(['Cash', 'Bank transfer', 'Cheque', 'Card', 'Mobile wallet'].map((m) => ({ v: m, t: m })))}</select></div><div><label>Note</label><input name="note"></div></div>
        <button class="btn">Save payment</button></form>` : ''}
      <div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  function receipt(id) {
    const p = st().payments.find((x) => x.id === id); if (!p) return;
    const rec = st()[p.kind].find((x) => x.id === p.recordId) || {};
    const mt = (n) => S.moneyText(n);
    const text = `${st().settings.company}\nPayment receipt ${p.no}\nDate: ${p.date}\n${p.kind === 'receivables' ? 'Received from' : 'Paid to'}: ${S.contactName(p.contactId)}\nAgainst: ${rec.doc || ''}\nAmount: ${mt(p.amount)}\nMethod: ${p.method}\nBalance after: ${mt(rec.id ? S.pendingOf(p.kind, rec) : 0)}`;
    modal(`<div class="receipt" id="receipt"><h3>${esc(st().settings.company)}</h3><p class="muted">Payment receipt</p>
      <table><tr><td>No.</td><td>${esc(p.no)}</td></tr><tr><td>Date</td><td>${esc(p.date)}</td></tr><tr><td>${p.kind === 'receivables' ? 'Received from' : 'Paid to'}</td><td>${esc(S.contactName(p.contactId))}</td></tr><tr><td>Against</td><td>${esc(rec.doc || '')}</td></tr><tr><td>Method</td><td>${esc(p.method)}</td></tr><tr><td>Amount</td><td><b>${money(p.amount)}</b></td></tr><tr><td>Balance after</td><td>${money(rec.id ? S.pendingOf(p.kind, rec) : 0)}</td></tr></table></div>
      <div class="btnrow noprint"><button class="btn" data-act="print">Print</button><button class="btn ghost" data-act="share" data-text="${esc(text)}">Share</button><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  function contactForm(c) {
    modal(`<h3>${c ? 'Edit' : 'New'} contact</h3><form data-submit="contact">
      <input type="hidden" name="id" value="${c ? c.id : ''}">
      <label>Name</label><input name="name" value="${esc(c ? c.name : '')}">
      <div class="two"><div><label>Type</label><select name="type">${opts([{ v: 'client', t: 'Client' }, { v: 'supplier', t: 'Supplier' }], c ? c.type : 'client')}</select></div>
      <div><label>Phone (with country code)</label><input name="phone" inputmode="tel" value="${esc(c ? c.phone : '')}"></div></div>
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
      <div class="btnrow"><button class="btn ghost" data-act="edit-contact" data-id="${id}">Edit</button>${c.phone && b.rec > 0 ? `<button class="btn ghost" data-act="remind-contact" data-id="${id}">WhatsApp reminder</button>` : ''}</div>
      <h4>Receivables</h4>${recs.map((r) => `<div class="row tap" data-act="open-record" data-kind="receivables" data-id="${r.id}"><div><b>${esc(r.doc)}</b><small>due ${esc(r.due)}</small></div><div class="right"><b>${money(S.pendingOf('receivables', r))}</b>${chip(S.statusOf('receivables', r))}</div></div>`).join('') || '<p class="muted">None.</p>'}
      <h4>Payables</h4>${pays.map((r) => `<div class="row tap" data-act="open-record" data-kind="payables" data-id="${r.id}"><div><b>${esc(r.doc)}</b><small>due ${esc(r.due)}</small></div><div class="right"><b>${money(S.pendingOf('payables', r))}</b>${chip(S.statusOf('payables', r))}</div></div>`).join('') || '<p class="muted">None.</p>'}
      <h4>Payments</h4>${pm.map((p) => `<div class="row"><div><b>${money(p.amount)}</b><small>${esc(p.no)} · ${esc(p.date)} · ${p.kind === 'receivables' ? 'received' : 'paid'}</small></div></div>`).join('') || '<p class="muted">None.</p>'}
      <div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  function whatsapp(contactId, pending, doc) {
    const c = S.contact(contactId); if (!c || !c.phone) return toast('Add a phone number to this contact first.', true);
    const msg = `Hello ${c.name}, this is a friendly reminder from ${st().settings.company}: ${money(pending)} is pending${doc ? ' on ' + doc : ''}. Thank you.`;
    window.open('https://wa.me/' + c.phone.replace(/\D/g, '') + '?text=' + encodeURIComponent(msg), '_blank');
  }

  function expenseForm() {
    modal(`<h3>Add expense</h3><form data-submit="expense">
      <div class="two"><div><label>Amount</label><input name="amount" type="number" step="0.01" min="0" inputmode="decimal"></div><div><label>Date</label><input name="date" type="date" value="${S.today()}"></div></div>
      <label>Category</label><select name="category">${opts(st().categories.map((c) => ({ v: c, t: c })))}</select>
      <label>Note</label><input name="note">
      ${S.isAdmin() ? '' : '<p class="muted">Your expense will wait for admin approval.</p>'}
      <div class="btnrow"><button class="btn">Save</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>`);
  }

  /* ---------- Sync Center import flow ---------- */
  let imp = null;
  function onFile(file) {
    const entity = $('#imp-entity').value; const reader = new FileReader();
    reader.onload = () => {
      const rows = Sync.parseCSV(String(reader.result));
      if (rows.length < 2) return toast('That file has no data rows.', true);
      imp = { entity, file: file.name, headers: rows[0], rows: rows.slice(1) };
      const def = Sync.ENTITIES[entity];
      const saved = st().profiles.find((p) => p.entity === entity);
      const guess = (f) => { const label = ((saved && saved.headers && saved.headers[f]) || def.fields[f]).toLowerCase(); const i = imp.headers.findIndex((h) => h.trim().toLowerCase() === label || h.trim().toLowerCase() === f.toLowerCase()); return i; };
      $('#imp-area').innerHTML = `<h4>Match the columns</h4>` + Object.keys(def.fields).map((f) => `<label>${def.fields[f]}${def.required.includes(f) ? ' *' : ''}</label><select data-map="${f}">${opts([{ v: '', t: '— none —' }].concat(imp.headers.map((h, i) => ({ v: String(i), t: h || 'Column ' + (i + 1) }))), String(guess(f) >= 0 ? guess(f) : ''))}</select>`).join('') + `<div class="btnrow"><button class="btn" data-act="stage">Review rows</button></div><div id="stage-out"></div>`;
    };
    reader.readAsText(file);
  }
  function currentMapping() { const m = {}; document.querySelectorAll('[data-map]').forEach((s) => (m[s.dataset.map] = s.value)); return m; }

  /* ---------- actions ---------- */
  const actions = {
    close: closeModal,
    'new-record': (el) => recordForm(el.dataset.kind),
    'open-record': (el) => recordDetail(el.dataset.kind, el.dataset.id),
    'new-expense': expenseForm,
    'new-contact': () => contactForm(null),
    'open-contact': (el) => contactDetail(el.dataset.id),
    'edit-contact': (el) => contactForm(S.contact(el.dataset.id)),
    'exp-status': (el) => guard(() => { S.setExpenseStatus(el.dataset.id, el.dataset.s); render(); }),
    receipt: (el) => receipt(el.dataset.id),
    print: () => { document.body.classList.add('printing'); window.print(); setTimeout(() => document.body.classList.remove('printing'), 500); },
    share: (el) => { const t = el.dataset.text; if (navigator.share) navigator.share({ text: t }).catch(() => {}); else if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Receipt text copied.')); },
    remind: (el) => { const r = st().receivables.find((x) => x.id === el.dataset.id); whatsapp(r.contactId, S.pendingOf('receivables', r), r.doc); },
    'remind-contact': (el) => whatsapp(el.dataset.id, contactBalance(el.dataset.id).rec),
    'switch-user': (el) => { S.switchUser(el.dataset.id); toast('Switched to ' + S.user().name); location.hash = '#home'; render(); },
    backup: () => download('ledgerflow-backup-' + S.today() + '.json', S.exportAll(), 'application/json'),
    sample: () => { if (confirm('Replace ALL data on this device with sample data?')) { S.loadSample(); toast('Sample data loaded.'); location.hash = '#home'; render(); } },
    reset: () => { if (confirm('Erase ALL data on this device? This cannot be undone. Download a backup first.')) { S.reset(); toast('All data erased.'); render(); } },
    export: (el) => download('ledgerflow-' + el.dataset.e + '-' + S.today() + '.csv', Sync.exportCSV(el.dataset.e, st().profiles.find((p) => p.entity === el.dataset.e)), 'text/csv'),
    'live-save': () => { st().live.serverUrl = $('#live-url').value.trim(); S.save(); toast('Saved.'); },
    stage: () => guard(() => {
      const mapping = currentMapping(); const def = Sync.ENTITIES[imp.entity];
      const miss = def.required.filter((f) => mapping[f] === '');
      if (miss.length) throw new Error('Map the required columns: ' + miss.map((f) => def.fields[f]).join(', '));
      imp.staged = Sync.stage(imp.entity, imp.headers, imp.rows, mapping); imp.mapping = mapping;
      const c = { NEW: 0, UPDATE: 0, SKIP: 0, ERROR: 0 }; imp.staged.forEach((r) => c[r.action]++);
      $('#stage-out').innerHTML = `<h4>Review</h4><p><span class="chip open">${c.NEW} new</span> <span class="chip partial">${c.UPDATE} update</span> <span class="chip paid">${c.SKIP} skip</span> <span class="chip overdue">${c.ERROR} error</span></p>` +
        imp.staged.filter((r) => r.action === 'ERROR').slice(0, 20).map((r) => `<div class="row"><small>Line ${r.line}: ${esc(r.error)}</small></div>`).join('') +
        `<div class="btnrow"><button class="btn" data-act="apply" ${c.NEW + c.UPDATE ? '' : 'disabled'}>Apply ${c.NEW + c.UPDATE} change(s)</button></div><p class="muted">Rows with errors are skipped. Re-uploading the same file changes nothing.</p>`;
    }),
    apply: () => guard(() => {
      const c = Sync.apply(imp.entity, imp.staged, imp.file);
      const headers = {}; Object.keys(imp.mapping).forEach((f) => { if (imp.mapping[f] !== '') headers[f] = imp.headers[Number(imp.mapping[f])]; });
      const profiles = st().profiles.filter((p) => p.entity !== imp.entity); profiles.push({ entity: imp.entity, headers }); st().profiles = profiles; S.save();
      toast(`Applied: ${c.NEW} new, ${c.UPDATE} updated.`); imp = null; render();
    })
  };

  const submits = {
    settings: (f) => { S.saveSettings(fd(f)); toast('Settings saved.'); render(); },
    member: (f) => { const d = fd(f); S.addMember(d.name, d.role); toast('Member added.'); render(); },
    contact: (f) => { S.saveContact(fd(f)); closeModal(); render(); toast('Contact saved.'); },
    record: (f) => { S.addRecord(f.dataset.kind, fd(f)); closeModal(); render(); toast('Saved.'); },
    expense: (f) => { S.addExpense(fd(f)); closeModal(); render(); toast('Expense saved.'); },
    payment: (f) => { const p = S.addPayment(f.dataset.kind, f.dataset.id, fd(f)); render(); receipt(p.id); toast('Payment recorded.'); }
  };

  document.addEventListener('click', (e) => {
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
    if (e.target.id === 'imp-file' && e.target.files[0]) onFile(e.target.files[0]);
    if (e.target.id === 'imp-entity') { $('#imp-area').innerHTML = ''; $('#imp-file').value = ''; imp = null; }
    if (e.target.id === 'restore-file' && e.target.files[0]) {
      const rd = new FileReader();
      rd.onload = () => guard(() => { if (confirm('Replace all data on this device with this backup?')) { S.importAll(String(rd.result)); toast('Backup restored.'); render(); } });
      rd.readAsText(e.target.files[0]);
    }
  });

  /* ---------- router ---------- */
  const TITLES = { home: 'Dashboard', receivables: 'Receivables', payables: 'Payables', expenses: 'Expenses', more: 'More', contacts: 'Contacts', reports: 'Reports', sync: 'Sync Center', live: 'Live Sync', settings: 'Settings' };
  const TABS = ['home', 'receivables', 'payables', 'expenses', 'more'];
  const route = () => { const r = location.hash.replace('#', '') || 'home'; return views[r] ? r : 'home'; };

  function render(keepQuery) {
    const r = route();
    if (!keepQuery && render._last !== r) views._q = '';
    render._last = r;
    $('#title').textContent = TITLES[r];
    $('#who').textContent = S.isAdmin() ? 'Admin' : S.user().name;
    $('#company').textContent = st().settings.company;
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === r || (a.dataset.tab === 'more' && !TABS.includes(r))));
    $('#back').style.visibility = TABS.includes(r) ? 'hidden' : 'visible';
    $('#view').innerHTML = views[r]();
    if (!keepQuery) window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => render());
  $('#back').addEventListener('click', () => (location.hash = '#more'));
  render();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
