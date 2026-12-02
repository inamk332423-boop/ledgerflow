'use strict';
/*
  Odoo adapter (read-only): Odoo -> phones.
  Reads customers/suppliers, posted customer invoices, posted vendor bills and posted payments
  through Odoo's external API (JSON-RPC). It NEVER writes to Odoo. Records made on phones stay
  in LedgerFlow until someone enters them in Odoo.

  config.adapter:
    { "type": "odoo", "url": "https://yourcompany.odoo.com", "db": "yourcompany",
      "login": "you@company.com", "apiKey": "...",        // or set the env var LEDGERFLOW_ODOO_KEY
      "fromDate": "2026-01-01",                           // optional: only documents from this date
      "companyId": 1 }                                    // optional: only this company
  Create the API key yourself in Odoo: your avatar > My Profile > Account Security > New API Key.
*/
const { log } = require('../lib/common');

const PAGE = 500;

module.exports = (cfg) => {
  const base = String(cfg.url || '').replace(/\/+$/, '');
  const apiKey = process.env.LEDGERFLOW_ODOO_KEY || cfg.apiKey;
  if (!base || !cfg.db || !cfg.login || !apiKey) throw new Error('Odoo adapter needs url, db, login and an API key (config.adapter.apiKey or env LEDGERFLOW_ODOO_KEY).');
  let uid = 0, rid = 0;
  const fieldCache = {};

  async function rpc(service, method, args) {
    const res = await fetch(base + '/jsonrpc', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: ++rid, params: { service, method, args } })
    });
    if (!res.ok) throw new Error('Odoo answered HTTP ' + res.status + '. Check the url.');
    const j = await res.json().catch(() => { throw new Error('Odoo did not answer with JSON. Check the url.'); });
    if (j.error) throw new Error('Odoo: ' + ((j.error.data && j.error.data.message) || j.error.message || 'error'));
    return j.result;
  }
  async function login() {
    if (uid) return uid;
    uid = await rpc('common', 'authenticate', [cfg.db, cfg.login, apiKey, {}]);
    if (!uid) throw new Error('Odoo refused the login. Check db, login and the API key (and that your Odoo plan allows the external API).');
    return uid;
  }
  const call = async (model, method, args, kw) => rpc('object', 'execute_kw', [cfg.db, await login(), apiKey, model, method, args, kw || {}]);

  /* only ask for fields this Odoo version really has (field names differ between versions) */
  async function existing(model, wanted) {
    if (!fieldCache[model]) fieldCache[model] = Object.keys(await call(model, 'fields_get', [], { attributes: ['type'] }));
    return wanted.filter((f) => fieldCache[model].includes(f));
  }
  async function all(model, domain, wanted) {
    const fields = await existing(model, wanted), out = [];
    for (let offset = 0; ; offset += PAGE) {
      const rows = await call(model, 'search_read', [domain], { fields, limit: PAGE, offset, order: 'id' });
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }
  const company = () => (cfg.companyId ? [['company_id', '=', Number(cfg.companyId)]] : []);
  const since = (field) => (cfg.fromDate ? [[field, '>=', cfg.fromDate]] : []);
  const rel = (v) => (Array.isArray(v) ? v[0] : v || '');
  const relName = (v) => (Array.isArray(v) ? v[1] : '');
  const f = (v) => (v === false || v == null ? '' : v);

  async function contacts() {
    const rows = await all('res.partner', [['active', '=', true], '|', ['customer_rank', '>', 0], ['supplier_rank', '>', 0]], ['id', 'name', 'phone', 'mobile', 'email', 'customer_rank', 'supplier_rank']);
    return rows.map((r) => ({ extId: 'ODOO-P-' + r.id, name: f(r.name), phone: f(r.phone) || f(r.mobile), email: f(r.email), type: (r.supplier_rank || 0) > 0 && !(r.customer_rank || 0) ? 'supplier' : 'client' }));
  }
  async function invoices(moveType) {
    const rows = await all('account.move', [['move_type', '=', moveType], ['state', '=', 'posted'], ...company(), ...since('invoice_date')], ['id', 'name', 'partner_id', 'amount_total_signed', 'amount_total', 'invoice_date', 'date', 'invoice_date_due']);
    return rows.map((r) => ({
      extId: 'ODOO-M-' + r.id, doc: f(r.name), contactExtId: r.partner_id ? 'ODOO-P-' + rel(r.partner_id) : '', contactName: relName(r.partner_id),
      total: Math.abs(r.amount_total_signed != null ? r.amount_total_signed : r.amount_total), date: f(r.invoice_date) || f(r.date), due: f(r.invoice_date_due)
    }));
  }
  async function payments() {
    const rows = await all('account.payment', [['state', 'in', ['posted', 'paid', 'in_process']], ['partner_type', 'in', ['customer', 'supplier']], ...company(), ...since('date')], ['id', 'name', 'amount', 'date', 'payment_type', 'journal_id', 'reconciled_invoice_ids', 'reconciled_bill_ids', 'ref', 'memo', 'payment_reference']);
    const out = [];
    for (const r of rows) {
      const docs = (r.reconciled_invoice_ids || []).concat(r.reconciled_bill_ids || []);
      if (docs.length !== 1) { if (!r.__warned) log('Skipping Odoo payment ' + f(r.name) + ': it must be linked to exactly one invoice or bill (it is linked to ' + docs.length + ').'); continue; }
      out.push({
        extId: 'ODOO-PAY-' + r.id, kind: r.payment_type === 'outbound' ? 'payment' : 'receipt', invoiceExtId: 'ODOO-M-' + docs[0], amount: r.amount, date: f(r.date),
        method: /cash/i.test(relName(r.journal_id)) ? 'Cash' : 'Bank', ref: f(r.memo) || f(r.payment_reference) || f(r.ref) || f(r.name)
      });
    }
    return out;
  }

  return {
    name: 'odoo',
    async read(coll) {
      if (coll === 'contacts') return contacts();
      if (coll === 'receivables') return invoices('out_invoice');
      if (coll === 'payables') return invoices('in_invoice');
      return payments();
    },
    async write(coll, rows) {
      if (rows.length) log('Not written to Odoo (read-only): ' + rows.length + ' ' + coll + ' row(s) made on phones. Enter them in Odoo by hand.');
    }
  };
};
