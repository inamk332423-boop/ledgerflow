'use strict';
/*
  SQLite adapter - for desktop software that keeps its data in a SQLite file.
  Map each record type to your table and columns in config.json. The ExternalID column must be unique (PRIMARY KEY or UNIQUE).
  For other databases (SQL Server, MySQL, PostgreSQL) a new adapter is needed - see docs/LIVE-SYNC.md.
*/
const { DatabaseSync } = require('node:sqlite');
const { FIELDS } = require('../lib/common');

module.exports = (cfg) => {
  const db = new DatabaseSync(cfg.path);
  const t = (coll) => { const m = cfg.tables && cfg.tables[coll]; if (!m) throw new Error('config.adapter.tables.' + coll + ' is missing'); return m; };
  const cols = (coll) => Object.entries(t(coll).columns).filter(([f, c]) => c && FIELDS[coll].includes(f));
  const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const kindValues = Object.assign({ receivables: 'receipt', payables: 'payment' }, cfg.kindValues || {});
  return {
    name: 'sqlite',
    async read(coll) {
      const m = t(coll), c = cols(coll);
      const rows = db.prepare('SELECT ' + c.map(([f, col]) => qi(col) + ' AS ' + qi(f)).join(', ') + ' FROM ' + qi(m.table) + (m.where ? ' WHERE ' + m.where : '')).all();
      return rows.map((r) => Object.assign({}, r)).filter((r) => String(r.extId == null ? '' : r.extId).trim());
    },
    async write(coll, rows) {
      const m = t(coll), c = cols(coll), ext = m.columns.extId;
      const sql = 'INSERT INTO ' + qi(m.table) + ' (' + c.map(([, col]) => qi(col)).join(', ') + ') VALUES (' + c.map(() => '?').join(', ') + ') ON CONFLICT(' + qi(ext) + ') DO UPDATE SET ' + c.filter(([f]) => f !== 'extId').map(([, col]) => qi(col) + '=excluded.' + qi(col)).join(', ');
      const st = db.prepare(sql);
      db.exec('BEGIN');
      try {
        rows.forEach((r) => st.run(...c.map(([f]) => (f === 'kind' ? kindValues[r.kind] || r.kind : r[f] == null ? null : r[f]))));
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
};
