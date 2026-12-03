/* End-to-end test of the connector against a real server: node connector/test/connector.test.js */
'use strict';
const { spawn, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 19500 + Math.floor(Math.random() * 400);
const base = 'http://127.0.0.1:' + PORT;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-conn-'));
let failed = 0, passed = 0;
const ok = (cond, name, extra) => { if (cond) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); } };
const call = async (method, url, token, body) => {
  const r = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const connector = (cfg, extra) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'connector', 'connector.js'), '--config', cfg, '--once'].concat(extra || []), { encoding: 'utf8' });
  return { out: (r.stdout || '') + (r.stderr || ''), code: r.status };
};
const docs = async (token) => { const all = []; let since = 0; for (;;) { const r = await call('GET', '/api/state?since=' + since + '&limit=200', token); all.push(...r.body.changes); since = r.body.seq; if (!r.body.more) break; } const m = {}; all.forEach((c) => { m[c.coll + '/' + c.id] = c; }); return m; };

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: path.join(tmp, 'srv'), SETUP_CODE: 'TEST-CODE', SERVE_APP: '0', LF_ENV_FILE: 'none' }) });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    const admin = (await call('POST', '/api/setup', null, { setupCode: 'TEST-CODE', name: 'Owner' })).body.token;
    const phone = (await call('POST', '/api/pair', null, { code: (await call('POST', '/api/codes', admin, { kind: 'phone' })).body.code, name: 'Phone' })).body.token;

    /* what the phones created (app side) */
    const push = (token, coll, id, data) => call('POST', '/api/push', token, { changes: [{ coll, id, baseRev: 0, data: Object.assign({ id }, data) }] });
    await push(phone, 'contacts', 'a1', { name: 'Beta Traders', phone: '+966500000001', type: 'client', note: '' });
    await push(phone, 'receivables', 'ar1', { doc: 'INV-0001', contactId: 'a1', total: 800, date: '2026-12-02', due: '2026-12-09', assignee: 'admin', note: '' });
    await push(phone, 'payments', 'ap1', { kind: 'receivables', recordId: 'ar1', contactId: 'a1', amount: 200, date: '2026-12-02', method: 'Bank', no: 'RCPT-00001', ref: 'TRX-1' });

    /* ============ SQLite desktop ============ */
    console.log('SQLite desktop database');
    const dbFile = path.join(tmp, 'desktop.db'), db = new DatabaseSync(dbFile);
    db.exec(`
      CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, email TEXT, kind TEXT);
      CREATE TABLE invoices (id TEXT PRIMARY KEY, number TEXT, customer_id TEXT, total REAL, inv_date TEXT, due_date TEXT);
      CREATE TABLE bills (id TEXT PRIMARY KEY, number TEXT, supplier_id TEXT, total REAL, bill_date TEXT, due_date TEXT);
      CREATE TABLE receipts (id TEXT PRIMARY KEY, kind TEXT, invoice_id TEXT, amount REAL, paid_on TEXT, method TEXT, reference TEXT);
      INSERT INTO customers VALUES ('C1','Acme Traders','+966511111111','acme@example.com','customer'), ('S1','Gulf Supplies','+966522222222','','supplier');
      INSERT INTO invoices VALUES ('I1','INV-100','C1',1000,'2026-11-20','2026-12-20');
      INSERT INTO bills VALUES ('B1','BILL-9','S1',500,'2026-11-25','2026-12-25');
      INSERT INTO receipts VALUES ('R1','receipt','I1',300,'2026-12-01','Cash','');
    `);
    const cfgFile = path.join(tmp, 'sqlite-config.json');
    let r = spawnSync(process.execPath, [path.join(ROOT, 'connector', 'connector.js'), 'pair', '--server', base, '--code', (await call('POST', '/api/codes', admin, { kind: 'connector' })).body.code, '--name', 'Office PC', '--config', cfgFile], { encoding: 'utf8' });
    ok(r.status === 0 && fs.existsSync(cfgFile), 'pair command saves a config file', r.stdout + r.stderr);
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    cfg.testMode = false;
    cfg.adapter = { type: 'sqlite', path: dbFile, tables: {
      contacts: { table: 'customers', columns: { extId: 'id', name: 'name', phone: 'phone', email: 'email', type: 'kind' } },
      receivables: { table: 'invoices', columns: { extId: 'id', doc: 'number', contactExtId: 'customer_id', total: 'total', date: 'inv_date', due: 'due_date' } },
      payables: { table: 'bills', columns: { extId: 'id', doc: 'number', contactExtId: 'supplier_id', total: 'total', date: 'bill_date', due: 'due_date' } },
      payments: { table: 'receipts', columns: { extId: 'id', kind: 'kind', invoiceExtId: 'invoice_id', amount: 'amount', date: 'paid_on', method: 'method', ref: 'reference' } } } };
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

    r = connector(cfgFile, ['--test']); ok(r.code === 0 && /\[test\] would send/.test(r.out), 'test mode only reports', r.out);
    let d = await docs(admin); ok(!d['contacts/x-C1'] && db.prepare("SELECT COUNT(*) n FROM customers").get().n === 2, 'test mode wrote nothing anywhere');

    r = connector(cfgFile); ok(r.code === 0, 'first real run succeeds', r.out);
    d = await docs(admin);
    ok(d['contacts/x-C1'] && d['contacts/x-C1'].data.name === 'Acme Traders' && d['contacts/x-C1'].data.type === 'client', 'desktop customer reaches the server');
    ok(d['contacts/x-S1'] && d['contacts/x-S1'].data.type === 'supplier', 'desktop supplier reaches the server as a supplier');
    ok(d['receivables/x-I1'] && d['receivables/x-I1'].data.total === 1000 && d['receivables/x-I1'].data.contactId === 'x-C1', 'desktop invoice reaches the server linked to its customer', d['receivables/x-I1']);
    ok(d['payables/x-B1'] && d['payables/x-B1'].data.contactId === 'x-S1', 'desktop bill reaches the server');
    ok(d['payments/x-R1'] && d['payments/x-R1'].data.recordId === 'x-I1' && d['payments/x-R1'].data.amount === 300, 'desktop receipt reaches the server against the right invoice', d['payments/x-R1']);
    const row = (sql) => db.prepare(sql).get();
    ok(row("SELECT name FROM customers WHERE id='APP-a1'") && row("SELECT name FROM customers WHERE id='APP-a1'").name === 'Beta Traders', 'phone-made client is written into the desktop database');
    const inv = row("SELECT * FROM invoices WHERE id='APP-ar1'"); ok(inv && inv.number === 'INV-0001' && inv.customer_id === 'APP-a1' && inv.total === 800, 'phone-made invoice is written with the right client and total', inv);
    const rc = row("SELECT * FROM receipts WHERE id='APP-ap1'"); ok(rc && rc.kind === 'receipt' && rc.invoice_id === 'APP-ar1' && rc.amount === 200 && rc.reference === 'TRX-1', 'phone-made payment is written as a receipt with its bank reference', rc);

    const seq1 = (await call('GET', '/api/health')).body.seq;
    r = connector(cfgFile); const seq2 = (await call('GET', '/api/health')).body.seq;
    ok(r.code === 0 && seq1 === seq2, 'running again changes nothing (idempotent)', { seq1, seq2, out: r.out });
    ok(db.prepare('SELECT COUNT(*) n FROM customers').get().n === 3 && db.prepare('SELECT COUNT(*) n FROM receipts').get().n === 2, 'no duplicate rows in the desktop database');

    console.log('changes after the first sync');
    let c1 = d['contacts/x-C1'];
    await call('POST', '/api/push', phone, { changes: [{ coll: 'contacts', id: 'x-C1', baseRev: c1.rev, data: Object.assign({}, c1.data, { phone: '+966599999999' }) }] });
    r = connector(cfgFile); ok(row("SELECT phone FROM customers WHERE id='C1'").phone === '+966599999999', 'a phone edit of a desktop client reaches the desktop database', r.out);
    db.exec("UPDATE customers SET name='Acme Trading Co' WHERE id='C1'");
    r = connector(cfgFile); d = await docs(admin); ok(d['contacts/x-C1'].data.name === 'Acme Trading Co' && d['contacts/x-C1'].data.phone === '+966599999999', 'a desktop edit reaches the server and keeps the phone edit', d['contacts/x-C1'].data);
    db.exec("INSERT INTO receipts VALUES ('R2','receipt','I1',900,'2026-12-02','Cash','')");
    r = connector(cfgFile); d = await docs(admin); ok(!d['payments/x-R2'] && /refused/i.test(r.out), 'a desktop receipt above the balance is refused by the server', r.out);
    const s3 = (await call('GET', '/api/health')).body.seq; r = connector(cfgFile); ok((await call('GET', '/api/health')).body.seq === s3, 'a refused receipt is not retried every cycle');
    db.exec("INSERT INTO receipts VALUES ('R3','receipt','I1',400,'2026-12-02','Bank','TRX-77')");
    r = connector(cfgFile); d = await docs(admin); ok(d['payments/x-R3'] && d['payments/x-R3'].data.ref === 'TRX-77', 'a valid desktop receipt is accepted with its reference');

    /* ============ CSV desktop ============ */
    console.log('CSV folder (any desktop software)');
    const ex = path.join(tmp, 'export'), im = path.join(tmp, 'import'); fs.mkdirSync(ex, { recursive: true });
    fs.writeFileSync(path.join(ex, 'contacts.csv'), 'ExternalID,Name,Phone,Email,Type\nK1,Zain Stores,+966533333333,,client\n');
    fs.writeFileSync(path.join(ex, 'receivables.csv'), 'ExternalID,Number,ContactExternalID,Total,Date,DueDate\nV1,INV-500,K1,"2,500.50",05/12/2026,20/12/2026\n');
    const cfg2 = Object.assign({}, cfg, { adapter: { type: 'csv', exportDir: ex, importDir: im } });
    // the same phone data lives on a second clean server database: reuse this server, the connector keeps its own state file
    const cfgCsv = path.join(tmp, 'csv-config.json'); fs.writeFileSync(cfgCsv, JSON.stringify(cfg2, null, 2));
    r = connector(cfgCsv); ok(r.code === 0, 'CSV run succeeds', r.out);
    d = await docs(admin);
    ok(d['receivables/x-V1'] && d['receivables/x-V1'].data.total === 2500.5 && d['receivables/x-V1'].data.date === '2026-12-05' && d['receivables/x-V1'].data.due === '2026-12-20', 'CSV invoice is read with comma amounts and DD/MM/YYYY dates', d['receivables/x-V1'] && d['receivables/x-V1'].data);
    const impContacts = fs.existsSync(path.join(im, 'contacts.csv')) ? fs.readFileSync(path.join(im, 'contacts.csv'), 'utf8') : '';
    ok(/APP-a1/.test(impContacts) && /Beta Traders/.test(impContacts), 'import/contacts.csv lists what the phones created');
    const impRec = fs.existsSync(path.join(im, 'receivables.csv')) ? fs.readFileSync(path.join(im, 'receivables.csv'), 'utf8') : '';
    ok(/INV-0001/.test(impRec) && /APP-ar1/.test(impRec) && /APP-a1/.test(impRec), 'import/receivables.csv has the phone invoice with its client reference', impRec);
    ok(/APP-ap1/.test(fs.readFileSync(path.join(im, 'payments.csv'), 'utf8')), 'import/payments.csv has the phone payment');
    // the desktop software imports the file and exports it again -> the rows stop being pending
    fs.appendFileSync(path.join(ex, 'contacts.csv'), 'APP-a1,Beta Traders,+966500000001,,client\n');
    r = connector(cfgCsv);
    ok(!/APP-a1/.test(fs.readFileSync(path.join(im, 'contacts.csv'), 'utf8')), 'after the desktop imports a row, it leaves the import file');
    ok(/APP-ar1/.test(fs.readFileSync(path.join(im, 'receivables.csv'), 'utf8')), 'rows the desktop has not imported yet stay in the import file');
    const seqA = (await call('GET', '/api/health')).body.seq; r = connector(cfgCsv); ok((await call('GET', '/api/health')).body.seq === seqA, 'CSV run is idempotent too');
  } catch (e) { failed++; console.log('  FAIL test crashed: ' + (e && e.stack || e)); }
  await new Promise((done) => { srv.on('exit', done); srv.kill(); });
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* OS cleans temp later */ }
  process.exit(failed ? 1 : 0);
})();
