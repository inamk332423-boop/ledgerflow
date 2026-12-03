/* Odoo adapter test against a mock Odoo and a real sync server: node connector/test/odoo.test.js */
'use strict';
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 19900 + Math.floor(Math.random() * 90), ODOO_PORT = PORT + 100;
const base = 'http://127.0.0.1:' + PORT;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-odoo-'));
let failed = 0, passed = 0;
const ok = (c, n, x) => { if (c) { passed++; console.log('  ok   ' + n); } else { failed++; console.log('  FAIL ' + n + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const call = async (method, url, token, body) => {
  const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

/* a tiny pretend Odoo: records, fields_get, search_read with paging; it counts any write attempt */
const DATA = {
  'res.partner': [
    { id: 1, name: 'Al Noor Trading', phone: '+966500000011', mobile: false, email: 'noor@example.com', customer_rank: 3, supplier_rank: 0 },
    { id: 2, name: 'Gulf Supplies', phone: false, mobile: '+966500000022', email: false, customer_rank: 0, supplier_rank: 2 }
  ],
  'account.move': [
    { id: 10, move_type: 'out_invoice', name: 'INV/2026/0001', partner_id: [1, 'Al Noor Trading'], amount_total_signed: 1150, invoice_date: '2026-11-01', date: '2026-11-01', invoice_date_due: '2026-12-01' },
    { id: 11, move_type: 'in_invoice', name: 'BILL/2026/0001', partner_id: [2, 'Gulf Supplies'], amount_total_signed: -460, invoice_date: '2026-11-05', date: '2026-11-05', invoice_date_due: false }
  ],
  'account.payment': [
    { id: 20, name: 'PBNK1/2026/0001', amount: 500, date: '2026-11-10', payment_type: 'inbound', journal_id: [1, 'Bank'], reconciled_invoice_ids: [10], memo: 'TRX-777' },
    { id: 21, name: 'PCSH1/2026/0001', amount: 100, date: '2026-11-11', payment_type: 'outbound', journal_id: [2, 'Cash'], reconciled_bill_ids: [11] },
    { id: 22, name: 'PBNK1/2026/0002', amount: 900, date: '2026-11-12', payment_type: 'inbound', journal_id: [1, 'Bank'], reconciled_invoice_ids: [10, 12] }
  ]
};
let writes = 0;
const odoo = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const { params, id } = JSON.parse(b), a = params.args;
    const reply = (result) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })); };
    if (params.service === 'common') return reply(a[2] === 'GOOD-KEY' ? 7 : false);
    const model = a[3], method = a[4], args = a[5], kw = a[6] || {};
    if (['create', 'write', 'unlink'].includes(method)) { writes++; return reply(true); }
    if (method === 'fields_get') {
      const o = {};
      Object.keys(DATA[model][0]).concat(model === 'account.payment' ? ['reconciled_bill_ids'] : []).forEach((k) => { o[k] = { type: 'x' }; });
      return reply(o);
    }
    if (method === 'search_read') {
      const mt = (args[0].find((d) => Array.isArray(d) && d[0] === 'move_type') || [])[2];
      const rows = DATA[model].filter((r) => !mt || r.move_type === mt).slice(kw.offset || 0, (kw.offset || 0) + kw.limit);
      return reply(rows.map((r) => { const o = {}; kw.fields.forEach((f) => { if (f in r) o[f] = r[f]; }); return o; }));
    }
    reply(null);
  });
});

(async () => {
  await new Promise((r) => odoo.listen(ODOO_PORT, '127.0.0.1', r));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: path.join(tmp, 'srv'), SETUP_CODE: 'TEST-CODE', SERVE_APP: '0', LF_ENV_FILE: 'none' }) });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    const admin = (await call('POST', '/api/setup', null, { setupCode: 'TEST-CODE', name: 'Owner' })).body.token;
    const code = (await call('POST', '/api/codes', admin, { kind: 'connector' })).body.code;
    const cfgFile = path.join(tmp, 'config.json');
    const pair = spawnSync(process.execPath, [path.join(ROOT, 'connector', 'connector.js'), 'pair', '--server', base, '--code', code, '--name', 'Odoo link', '--config', cfgFile], { encoding: 'utf8' });
    ok(fs.existsSync(cfgFile), 'connector paired', pair.stdout + pair.stderr);
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    cfg.testMode = false; cfg.owners = { contacts: 'desktop', receivables: 'desktop', payables: 'desktop', payments: 'desktop' };
    cfg.adapter = { type: 'odoo', url: 'http://127.0.0.1:' + ODOO_PORT, db: 'demo', login: 'me@example.com', apiKey: 'GOOD-KEY' };
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    const run = () => new Promise((done) => { const p = spawn(process.execPath, [path.join(ROOT, 'connector', 'connector.js'), '--config', cfgFile, '--once']); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { o += d; }); p.on('exit', () => done(o)); });

    let out = await run();
    const st = (await call('GET', '/api/state?since=0&limit=500', admin)).body.changes, by = (c) => st.filter((x) => x.coll === c).map((x) => x.data);
    ok(by('contacts').length === 2, 'both Odoo partners reached the server', out);
    const sup = by('contacts').find((c) => c.name === 'Gulf Supplies');
    ok(sup && sup.type === 'supplier' && sup.phone === '+966500000022', 'supplier type and mobile fallback', sup);
    const inv = by('receivables')[0], bill = by('payables')[0];
    ok(inv && inv.doc === 'INV/2026/0001' && inv.total === 1150 && inv.due === '2026-12-01', 'customer invoice mapped', inv);
    ok(bill && bill.total === 460 && bill.date === '2026-11-05', 'vendor bill amount is positive', bill);
    const pays = by('payments'), p500 = pays.find((p) => p.amount === 500), p100 = pays.find((p) => p.amount === 100);
    ok(pays.length === 2, 'two single-invoice payments sent', pays.length);
    ok(/Skipping Odoo payment PBNK1\/2026\/0002/.test(out), 'a payment spread over two invoices is skipped with a message', out);
    ok(p500 && p500.method === 'Bank' && p500.ref === 'TRX-777', 'bank payment keeps its reference', p500);
    ok(p100 && p100.kind === 'payables' && p100.method === 'Cash', 'outbound cash payment is a payable payment', p100);

    const seq = (await call('GET', '/api/health')).body.seq; await run();
    ok((await call('GET', '/api/health')).body.seq === seq, 'second run sends nothing new');

    /* a phone-made record is never written into Odoo */
    const phone = (await call('POST', '/api/pair', null, { code: (await call('POST', '/api/codes', admin, { kind: 'phone' })).body.code, name: 'Phone' })).body.token;
    await call('POST', '/api/push', phone, { changes: [{ coll: 'contacts', id: 'a1', baseRev: 0, data: { id: 'a1', name: 'Phone Client', phone: '', type: 'client', note: '' } }] });
    cfg.owners.contacts = 'both'; fs.writeFileSync(cfgFile, JSON.stringify(cfg)); out = await run();
    ok(writes === 0, 'nothing was ever written, created or deleted in Odoo', writes);
    ok(/Not written to Odoo \(read-only\): 1 contacts/.test(out), 'the connector says phone-made rows stay out of Odoo', out);

    cfg.adapter.apiKey = 'WRONG'; fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    ok(/Odoo refused the login/.test(await run()), 'a wrong API key gives a clear message');
  } catch (e) { failed++; console.log('  FAIL test crashed: ' + (e && e.stack || e)); }
  odoo.close();
  await new Promise((done) => { srv.on('exit', done); srv.kill(); });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temp */ }
  process.exit(failed ? 1 : 0);
})();
