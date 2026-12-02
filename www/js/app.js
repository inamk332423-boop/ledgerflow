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
    return `
      <div class="grid4">
        <div class="card stat tap" data-act="go" data-to="receivables"><small>Total receivable</small><b class="pos">${money(t.receivable)}</b></div>
        <div class="card stat tap" data-act="go" data-to="payables"><small>Total payable</small><b class="neg">${money(t.payable)}</b></div>
        <div class="card stat tap" data-act="net"><small>Net position</small><b class="${t.net >= 0 ? 'pos' : 'neg'}">${money(t.net)}</b></div>
        <div class="card stat tap" data-act="go" data-to="expenses"><small>Expenses this month</small><b>${money(t.expenses)}</b></div>
      </div>
      ${payCard('receivables')}
      ${payCard('payables')}
      ${!st().contacts.length ? '<div class="card tip"><b>Start here:</b> add a contact, then create a receivable or payable. Tap <b>More → Sync Center</b> to import from Excel/CSV.</div>' : ''}`;
  };

  function recordList(kind) {
    const K = KINDS[kind]; const q = (views._q || '').toLowerCase();
    const list = S.visible(kind).filter((r) => !q || (r.doc + ' ' + S.contactName(r.contactId)).toLowerCase().includes(q)).slice().reverse();
    return `
      <div class="toolbar"><input id="search" placeholder="Search ${K.title.toLowerCase()}…" value="${esc(views._q || '')}"><button class="btn" data-act="new-record" data-kind="${kind}">+ New</button></div>
      ${list.length ? list.map((r) => { const s = S.statusOf(kind, r); return `
        <div class="card row tap rowline" data-act="open-record" data-kind="${kind}" data-id="${r.id}">
          <b class="nm">${esc(S.contactName(r.contactId))}</b>
          <b class="amt">${money(S.pendingOf(kind, r))}</b>
          ${chip(s)}
          ${kind === 'receivables' && S.pendingOf(kind, r) > 0 ? '<button class="wa" data-act="remind" data-id="' + r.id + '" aria-label="WhatsApp reminder to ' + esc(S.contactName(r.contactId)) + '" title="WhatsApp reminder"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21"/><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"/></svg></button>' : ''}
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
      <div class="card"><h3>By ${L.who}</h3>${x.contacts.length ? x.contacts.map((c) => '<div class="row"><div><b>' + esc(c.name) + '</b><small>' + c.n + ' · ' + settledLc + ' ' + money(c.settled) + ' of ' + money(c.billed) + '</small></div><b class="' + (c.pending > 0 ? posCls : 'muted') + '">' + money(c.pending) + '</b></div>').join('') : '<p class="muted">No data yet.</p>'}</div>
      <div class="card"><h3>${L.over}</h3>${x.overdueRecs.length ? x.overdueRecs.slice().sort((p, q) => p.due.localeCompare(q.due)).map((r) => '<div class="row tap" data-act="open-record" data-kind="' + kind + '" data-id="' + r.id + '"><div><b>' + esc(S.contactName(r.contactId)) + '</b><small>' + esc(r.doc) + ' · due ' + esc(r.due) + '</small></div><b class="neg">' + money(S.pendingOf(kind, r)) + '</b></div>').join('') : '<p class="muted">Nothing overdue.</p>'}</div>
      <div class="card"><h3>Last 6 months</h3>
        <div class="trend">${x.months.map((m) => '<div class="col"><div class="stack"><i class="y" style="height:' + Math.round((m.billed / max) * 100) + '%" title="' + L.billed + '"></i><i class="g" style="height:' + Math.round((m.settled / max) * 100) + '%" title="' + L.settled + '"></i></div><small>' + m.key.slice(5) + '</small></div>').join('')}</div>
        <p class="legend"><span class="dot y"></span>${L.billed} <span class="dot g"></span>${L.settled}</p></div>
      <div class="card"><h3>${L.pays}</h3>${x.pays.length ? x.pays.slice().sort((p, q) => q.date.localeCompare(p.date)).slice(0, 10).map((p) => '<div class="row tap" data-act="open-contact" data-id="' + p.contactId + '"><div><b>' + esc(S.contactName(p.contactId)) + '</b><small>' + esc(p.no) + ' · ' + esc(p.date) + ' · ' + esc(p.method) + '</small></div><b class="' + posCls + '">' + money(p.amount) + '</b></div>').join('') : '<p class="muted">No payments yet.</p>'}</div>
      <div class="btnrow"><button class="btn ghost" data-act="rep-csv" data-kind="${kind}">Download ${isR ? 'receivables' : 'payables'} report (CSV)</button></div>`;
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
      <div class="card"><h3>By category</h3>${bars(S.expenseBy('category'))}</div>
      ${S.isAdmin() ? '<div class="card"><h3>By member</h3>' + bars(S.expenseBy('by')) + '</div>' : ''}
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
      <h4>Payments</h4>${pays.length ? pays.map((p) => `<div class="row"><div><b>${money(p.amount)}</b><small>${esc(p.no)} · ${esc(p.date)} · ${esc(p.method)}${p.slip ? ' · slip attached' : ''}</small></div><button class="btn sm ghost" data-act="receipt" data-id="${p.id}">Receipt</button></div>`).join('') : '<p class="muted">No payments yet.</p>'}
      ${pend > 0 ? `<h4>${kind === 'receivables' ? 'Record payment received' : 'Record payment made'}</h4>
      <form data-submit="payment" data-kind="${kind}" data-id="${id}">
        <div class="two"><div><label>Amount</label><input name="amount" type="number" step="0.01" min="0" inputmode="decimal" value="${pend}"></div>
        <div><label>Date</label><input name="date" type="date" value="${S.today()}"></div></div>
        <div class="two"><div><label>Method</label><select name="method" id="pay-method">${opts([{ v: 'Cash', t: 'Cash' }, { v: 'Bank', t: 'Bank' }])}</select></div><div><label>Note</label><input name="note"></div></div>
        <div id="bank-box" hidden>
          <label>Bank reference / transaction no. (optional)</label><input name="ref" placeholder="e.g. TRX-48213">
          <label>Payment slip (optional)</label>
          <input type="file" id="slip-file" name="slipfile" accept="image/*,application/pdf">
          <p class="muted" id="slip-info">Attach a photo or PDF of the bank slip. You can skip this.</p>
        </div>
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
      <div class="btnrow noprint">${p.slip ? '<button class="btn ghost" data-act="view-slip" data-id="' + p.id + '">View slip</button>' : ''}<button class="btn" data-act="print">Print</button><button class="btn ghost" data-act="share" data-text="${esc(text)}">Share</button><button class="btn ghost" data-act="close">Close</button></div>`);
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
      <h4>Payments</h4>${pm.map((p) => `<div class="row tap" data-act="open-record" data-kind="${p.kind}" data-id="${p.recordId}"><div><b>${money(p.amount)}</b><small>${esc(p.no)} · ${esc(p.date)} · ${p.kind === 'receivables' ? 'received' : 'paid'}</small></div></div>`).join('') || '<p class="muted">None.</p>'}
      <div class="btnrow"><button class="btn ghost" data-act="close">Close</button></div>`);
  }

  function whatsapp(contactId, pending, doc) {
    const c = S.contact(contactId); if (!c || !c.phone) return toast('Add a phone number to this contact first.', true);
    const msg = `Hello ${c.name}, this is a friendly reminder from ${st().settings.company}: ${S.moneyText(pending)} is pending${doc ? ' on ' + doc : ''}. Thank you.`;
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
    const set = (data) => { slip = { data, name: file.name }; info.textContent = 'Attached: ' + file.name + ' (' + Math.round(data.length / 1024) + ' KB). Pick another file to replace it.'; };
    if (/^image\//.test(file.type)) return compressImage(file, set);
    if (file.type === 'application/pdf') {
      if (file.size > 500 * 1024) { $('#slip-file').value = ''; return toast('PDF is over 500 KB. Attach a photo of the slip instead.', true); }
      const rd = new FileReader(); rd.onload = () => set(String(rd.result)); rd.readAsDataURL(file); return;
    }
    $('#slip-file').value = ''; toast('Attach a photo or a PDF.', true);
  }

  const actions = {
    close: closeModal,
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
      const isPdf = p.slip.startsWith('data:application/pdf');
      modal('<h3>Payment slip · ' + esc(p.no) + '</h3>' + (isPdf ? '<p><a class="btn" href="' + p.slip + '" download="' + esc(p.slipName || 'slip.pdf') + '">Download PDF</a></p>' : '<img class="slipimg" alt="Payment slip" src="' + p.slip + '">') + '<div class="btnrow"><button class="btn ghost" data-act="receipt" data-id="' + p.id + '">Back to receipt</button><button class="btn ghost" data-act="close">Close</button></div>');
    },
    'rep-tab': (el) => { views._rep = el.dataset.tab; render(); },
    'rep-csv': (el) => download('ledgerflow-' + el.dataset.kind + '-report-' + S.today() + '.csv', reportCSV(el.dataset.kind), 'text/csv'),
    'new-record': (el) => recordForm(el.dataset.kind),
    'open-record': (el) => { resetSlip(); recordDetail(el.dataset.kind, el.dataset.id); },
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
    payment: (f) => { const d = fd(f); delete d.slipfile; if (d.method === 'Bank' && slip) { d.slip = slip.data; d.slipName = slip.name; } const p = S.addPayment(f.dataset.kind, f.dataset.id, d); resetSlip(); render(); receipt(p.id); toast('Payment recorded.'); }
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
    if (e.target.id === 'pay-method') { const bank = e.target.value === 'Bank'; $('#bank-box').hidden = !bank; if (!bank) { resetSlip(); $('#slip-file').value = ''; $('#slip-info').textContent = 'Attach a photo or PDF of the bank slip. You can skip this.'; } }
    if (e.target.id === 'slip-file') { if (e.target.files[0]) onSlip(e.target.files[0]); else { resetSlip(); } }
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
    $('#back').style.visibility = r === 'home' ? 'hidden' : 'visible';
    $('#view').innerHTML = views[r]();
    if (!keepQuery) window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => render());
  $('#back').addEventListener('click', () => { location.hash = '#home'; });

  /* Android hardware back key: close a dialog first, then go home, then leave the app */
  const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (capApp && capApp.addListener) {
    capApp.addListener('backButton', () => {
      if ($('#modal').classList.contains('open')) closeModal();
      else if (route() !== 'home') location.hash = '#home';
      else capApp.exitApp();
    });
  }
  render();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
