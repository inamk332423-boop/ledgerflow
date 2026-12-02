/* Sync Center: CSV import with column mapping + staged review, and export in desktop headers. */
(function () {
  const ENTITIES = {
    contacts: { label: 'Contacts', fields: { extId: 'External ID', name: 'Name', phone: 'Phone', email: 'Email', type: 'Type (client/supplier)' }, required: ['extId', 'name'] },
    receivables: { label: 'Receivables', fields: { extId: 'External ID', doc: 'Invoice no.', contactName: 'Client name', total: 'Total', date: 'Date', due: 'Due date' }, required: ['extId', 'contactName', 'total'] },
    payables: { label: 'Payables', fields: { extId: 'External ID', doc: 'Bill no.', contactName: 'Supplier name', total: 'Total', date: 'Date', due: 'Due date' }, required: ['extId', 'contactName', 'total'] }
  };

  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = ''; rows.push(row); row = [];
      } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
  }

  const esc = (v) => { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

  function normDate(v) {
    v = String(v || '').trim();
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const m = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    return null;
  }

  /* Build staged rows: NEW / UPDATE / SKIP / ERROR. Nothing touches live data here. */
  function stage(entity, headers, rows, mapping) {
    const def = ENTITIES[entity], st = S.state;
    const idx = {}; Object.keys(mapping).forEach((f) => { if (mapping[f] !== '' && mapping[f] != null) idx[f] = Number(mapping[f]); });
    const seen = new Set();
    return rows.map((r, n) => {
      const v = {}; Object.keys(idx).forEach((f) => { v[f] = (r[idx[f]] || '').trim(); });
      const out = { line: n + 2, values: v, action: 'NEW', error: '' };
      const missing = def.required.filter((f) => !v[f]);
      if (missing.length) { out.action = 'ERROR'; out.error = 'Missing ' + missing.map((f) => def.fields[f]).join(', '); return out; }
      if (seen.has(v.extId)) { out.action = 'ERROR'; out.error = 'Duplicate External ID in file'; return out; }
      seen.add(v.extId);
      if (entity !== 'contacts') {
        const t = parseFloat(String(v.total).replace(/,/g, ''));
        if (!(t > 0)) { out.action = 'ERROR'; out.error = 'Total must be a positive number'; return out; }
        v.total = S.round2(t);
        for (const f of ['date', 'due']) { if (v[f]) { const d = normDate(v[f]); if (d === null) { out.action = 'ERROR'; out.error = 'Bad ' + f + ' (use YYYY-MM-DD or DD/MM/YYYY)'; return out; } v[f] = d; } }
        const c = st.contacts.find((x) => x.name.toLowerCase() === v.contactName.toLowerCase());
        if (!c) { out.action = 'ERROR'; out.error = 'Contact "' + v.contactName + '" not found — import contacts first'; return out; }
        v.contactId = c.id;
      }
      const existing = st[entity].find((x) => x.extId && x.extId === v.extId);
      if (existing) {
        const keys = entity === 'contacts' ? ['name', 'phone', 'email'] : ['total', 'doc', 'date', 'due', 'contactId'];
        const changed = keys.some((k) => v[k] !== undefined && v[k] !== '' && String(existing[k]) !== String(v[k]));
        out.action = changed ? 'UPDATE' : 'SKIP';
      }
      return out;
    });
  }

  function apply(entity, staged, fileName) {
    const st = S.state; const c = { NEW: 0, UPDATE: 0, SKIP: 0, ERROR: 0 };
    staged.forEach((r) => {
      c[r.action]++;
      const v = r.values;
      if (r.action === 'NEW') {
        if (entity === 'contacts') S.saveContact({ name: v.name, phone: v.phone, email: v.email, type: /supp/i.test(v.type || '') ? 'supplier' : 'client', extId: v.extId });
        else S.addRecord(entity, { contactId: v.contactId, total: v.total, doc: v.doc, date: v.date, due: v.due, extId: v.extId });
      } else if (r.action === 'UPDATE') {
        const ex = st[entity].find((x) => x.extId === v.extId);
        ['name', 'phone', 'email', 'doc', 'date', 'due', 'contactId'].forEach((k) => { if (v[k]) ex[k] = v[k]; });
        if (v.total) {
          const paid = S.paidOf(entity, ex.id);
          if (v.total < paid) { c.UPDATE--; c.ERROR++; return; } // never let total drop below payments already taken
          ex.total = v.total;
        }
      }
    });
    st.batches.unshift({ id: S.uid(), at: new Date().toISOString(), entity, file: fileName, counts: c, errors: staged.filter((r) => r.action === 'ERROR').map((r) => ({ line: r.line, error: r.error })) });
    st.batches = st.batches.slice(0, 50);
    S.save();
    return c;
  }

  function exportCSV(entity, profile) {
    const st = S.state, def = ENTITIES[entity];
    const fields = Object.keys(def.fields);
    const header = fields.map((f) => (profile && profile.headers && profile.headers[f]) || def.fields[f]);
    const lines = [header.map(esc).join(',')];
    st[entity].forEach((r) => {
      const row = fields.map((f) => {
        if (f === 'contactName') return S.contactName(r.contactId);
        if (f === 'type') return r.type || '';
        return r[f] == null ? '' : r[f];
      });
      lines.push(row.map(esc).join(','));
    });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  window.Sync = { ENTITIES, parseCSV, stage, apply, exportCSV };
})();
