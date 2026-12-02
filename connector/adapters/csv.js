'use strict';
/*
  CSV folder adapter - works with any desktop accounting software that can export and import CSV/Excel files.
    exportDir : the desktop software saves its exports here (contacts.csv, receivables.csv, payables.csv, payments.csv)
    importDir : the connector writes what the phones created here; import these files into the desktop software.
  The files in importDir always hold everything the desktop does not have yet, so a missed import is never lost.
  The desktop software must keep the "ExternalID" column when it imports, so the record comes back in the next export.
*/
const fs = require('node:fs');
const path = require('node:path');
const { FIELDS, parseCSV, toCSV, log } = require('../lib/common');

const DEFAULT_HEADERS = {
  extId: 'ExternalID', name: 'Name', phone: 'Phone', email: 'Email', type: 'Type', doc: 'Number', contactExtId: 'ContactExternalID', contactName: 'ContactName',
  total: 'Total', date: 'Date', due: 'DueDate', kind: 'Kind', invoiceExtId: 'InvoiceExternalID', amount: 'Amount', method: 'Method', ref: 'Reference'
};

module.exports = (cfg) => {
  const headers = (coll) => Object.assign({}, DEFAULT_HEADERS, (cfg.columns && cfg.columns[coll]) || {});
  const warned = new Set();
  return {
    name: 'csv',
    async read(coll) {
      const file = path.join(cfg.exportDir, coll + '.csv');
      if (!fs.existsSync(file)) { if (!warned.has(file)) { warned.add(file); log('No export file yet: ' + file); } return []; }
      const rows = parseCSV(fs.readFileSync(file, 'utf8'));
      if (rows.length < 2) return [];
      const head = rows[0].map((h) => h.trim().toLowerCase()), map = headers(coll), idx = {};
      FIELDS[coll].forEach((f) => { const i = head.indexOf(String(map[f]).toLowerCase()); if (i >= 0) idx[f] = i; });
      if (idx.extId === undefined) throw new Error(file + ' has no "' + map.extId + '" column.');
      return rows.slice(1).map((r) => { const o = {}; Object.keys(idx).forEach((f) => { o[f] = r[idx[f]]; }); return o; }).filter((o) => String(o.extId || '').trim());
    },
    async write(coll, rows) {
      fs.mkdirSync(cfg.importDir, { recursive: true });
      const map = headers(coll), fields = FIELDS[coll];
      const file = path.join(cfg.importDir, coll + '.csv'), text = toCSV(fields.map((f) => map[f]), rows.map((r) => fields.map((f) => r[f])));
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
      fs.writeFileSync(file, text);
    }
  };
};
