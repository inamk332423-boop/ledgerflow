'use strict';
/* Shared helpers for the LedgerFlow desktop connector. */

/* the fields the connector exchanges for each record type */
const FIELDS = {
  contacts: ['extId', 'name', 'phone', 'email', 'type'],
  receivables: ['extId', 'doc', 'contactExtId', 'contactName', 'total', 'date', 'due'],
  payables: ['extId', 'doc', 'contactExtId', 'contactName', 'total', 'date', 'due'],
  payments: ['extId', 'kind', 'invoiceExtId', 'amount', 'date', 'method', 'ref']
};
/* the fields that decide whether two rows are "the same" (contactName is only a convenience for people) */
const COMPARE = {
  contacts: ['name', 'phone', 'email', 'type'],
  receivables: ['doc', 'contactExtId', 'total', 'date', 'due'],
  payables: ['doc', 'contactExtId', 'total', 'date', 'due'],
  payments: ['kind', 'invoiceExtId', 'amount', 'date', 'method', 'ref']
};

const str = (v) => (v == null ? '' : String(v).trim());
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0; };
function date(v) {
  v = str(v); if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const m = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  return m ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : '';
}
const kindOf = (v) => { const s = str(v).toLowerCase(); return /rec|customer|client|sale|\bin\b/.test(s) ? 'receivables' : /pay|out|supplier|purchase|disb/.test(s) ? 'payables' : 'receivables'; };

/* make a row from the desktop look the same way every time */
function normalize(coll, row) {
  const o = { extId: str(row.extId) };
  if (coll === 'contacts') Object.assign(o, { name: str(row.name), phone: str(row.phone), email: str(row.email), type: /supp|vend/i.test(str(row.type)) ? 'supplier' : 'client' });
  else if (coll === 'payments') Object.assign(o, { kind: kindOf(row.kind), invoiceExtId: str(row.invoiceExtId), amount: num(row.amount), date: date(row.date), method: str(row.method) || 'Cash', ref: str(row.ref) });
  else Object.assign(o, { doc: str(row.doc), contactExtId: str(row.contactExtId), contactName: str(row.contactName), total: num(row.total), date: date(row.date), due: date(row.due) || date(row.date) });
  return o;
}
const sig = (coll, row) => JSON.stringify(COMPARE[coll].map((f) => row[f]));

/* tiny CSV reader / writer (UTF-8, quotes, CRLF) */
function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const rows = []; let row = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}
const csvCell = (v) => { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const toCSV = (header, rows) => '﻿' + [header].concat(rows).map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

const log = (...a) => console.log('[' + new Date().toLocaleTimeString() + ']', ...a);

module.exports = { FIELDS, COMPARE, normalize, sig, parseCSV, toCSV, log, str, num, date };
