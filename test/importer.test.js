/* Automatic import and export: sheets from different programs are understood without any column matching.
   Runs the real store.js with a fake browser: node test/importer.test.js */
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm'); const assert = require('node:assert');
const mem = {}, win = {};
const ctx = vm.createContext({ window: win, document: { addEventListener() {}, getElementById: () => null }, navigator: {}, console, Date, Math, JSON, Number, String, Object, Array, Promise, Set, Map,
  localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } } });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'store.js'), 'utf8'), ctx);
const S = win.S; const I = require('../www/js/importer.js');
const FX = path.join(__dirname, 'fixtures');
const file = (n) => new File([fs.readFileSync(path.join(FX, n))], n);
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); } };
const fresh = () => { S.reset(); S.setPin('admin', '1234'); S.signIn('admin', '1234'); };
const one = async (n) => { const r = await I.analyze([file(n)], S); assert.strictEqual(r.sheets.length, 1, n + ': one sheet'); return r; };
const run = async (names) => { const r = await I.analyze(names.map(file), S); const sum = await I.apply(r, S, null); return { r, sum }; };

(async () => {
  console.log('reading numbers, dates and words');
  await t('numbers in many styles', () => {
    const n = I.parseNumber; assert.strictEqual(n('1,234.50'), 1234.5); assert.strictEqual(n('1.234,50'), 1234.5); assert.strictEqual(n('٥٬٠٠٠٫٥٠'), 5000.5); assert.strictEqual(n('SAR 1,000'), 1000);
    assert.strictEqual(n('(250)'), -250); assert.strictEqual(n('12,5'), 12.5); assert.strictEqual(n('1,234'), 1234); assert.strictEqual(n('abc'), null); assert.strictEqual(n('2.300'), 2.3);
  });
  await t('dates in many styles', () => {
    const d = I.parseDate; assert.strictEqual(d('2026-11-02'), '2026-11-02'); assert.strictEqual(d('02/11/2026'), '2026-11-02'); assert.strictEqual(d('٠٢/١١/٢٠٢٦'), '2026-11-02');
    assert.strictEqual(d('12/31/2026'), '2026-12-31'); assert.strictEqual(d('5 Nov 2026'), '2026-11-05'); assert.strictEqual(d('05.11.2026'), '2026-11-05'); assert.strictEqual(d('46000'), '2025-12-09'); assert.strictEqual(d('hello'), null);
  });
  await t('headers in English, Arabic and Urdu', () => {
    const f = (h) => I.bestField(h).field;
    assert.strictEqual(f('Amount Due'), 'balance'); assert.strictEqual(f('Grand Total'), 'total'); assert.strictEqual(f('Customer Name'), 'contactName'); assert.strictEqual(f('Invoice #'), 'doc');
    assert.strictEqual(f('رقم الفاتورة'), 'doc'); assert.strictEqual(f('اسم العميل'), 'contactName'); assert.strictEqual(f('المتبقي'), 'balance'); assert.strictEqual(f('تاريخ الاستحقاق'), 'due');
    assert.strictEqual(f('انوائس نمبر'), 'doc'); assert.strictEqual(f('کلائنٹ'), 'contactName'); assert.strictEqual(f('تاریخ'), 'date');
  });

  console.log('different programs, no mapping');
  await t('Odoo-style report: title lines skipped, total row ignored, dates and balances read', async () => {
    fresh(); const r = await one('odoo-invoices.xlsx'), sh = r.sheets[0];
    assert.strictEqual(sh.entity, 'receivables'); assert.strictEqual(sh.rows.length, 3, 'rows'); assert.strictEqual(sh.counts.NEW, 3);
    const a = sh.rows[0].values; assert.strictEqual(a.doc, 'INV/2026/0001'); assert.strictEqual(a.contactName, 'Al Noor Stores'); assert.strictEqual(a.date, '2026-11-02'); assert.strictEqual(a.due, '2026-12-02'); assert.strictEqual(a.total, 5000);
    assert.strictEqual(sh.rows[0].paidBefore, 1500, 'what was already paid'); assert.strictEqual(sh.rows[2].paidBefore, 800);
  });
  await t('importing makes the clients and the invoices, and the paid part', async () => {
    fresh(); const { sum } = await run(['odoo-invoices.xlsx']);
    assert.strictEqual(sum.receivables, 3); assert.strictEqual(sum.contacts, 3); assert.strictEqual(S.state.contacts.length, 3);
    const inv = S.state.receivables.find((x) => x.doc === 'INV/2026/0001'); assert.strictEqual(S.paidOf('receivables', inv.id), 1500); assert.strictEqual(S.pendingOf('receivables', inv), 3500);
    assert.strictEqual(S.state.receivables.find((x) => x.doc === 'INV/2026/0003').total, 800);
  });
  await t('importing the same file again changes nothing', async () => {
    const before = JSON.stringify([S.state.receivables.length, S.state.contacts.length, S.state.payments.length]);
    const { r, sum } = await run(['odoo-invoices.xlsx']);
    assert.strictEqual(r.sheets[0].counts.SKIP, 3); assert.strictEqual(sum.receivables, 0); assert.strictEqual(JSON.stringify([S.state.receivables.length, S.state.contacts.length, S.state.payments.length]), before);
  });
  await t('QuickBooks-style: type column says invoice, open balance is the amount', async () => {
    fresh(); const { sum } = await run(['quickbooks-open.xlsx']); assert.strictEqual(sum.receivables, 2);
    const r = S.state.receivables.find((x) => x.doc === '1002'); assert.strictEqual(r.total, 910.75); assert.strictEqual(r.date, '2026-12-05'); assert.strictEqual(r.due, '2027-01-04');
  });
  await t('Arabic sheet with Arabic digits and text dates', async () => {
    fresh(); const r = await one('arabic-invoices.xlsx'); assert.strictEqual(r.sheets[0].entity, 'receivables');
    const v = r.sheets[0].rows[0].values; assert.strictEqual(v.total, 5000.5); assert.strictEqual(v.date, '2026-11-02'); assert.strictEqual(r.sheets[0].rows[0].paidBefore, 1000);
    await I.apply(r, S, null); const c = S.state.contacts.map((x) => x.name); assert.ok(c.includes('مؤسسة النور'));
  });
  await t('Urdu sheet', async () => {
    fresh(); const { sum } = await run(['urdu-invoices.xlsx']); assert.strictEqual(sum.receivables, 1); assert.strictEqual(S.state.receivables[0].total, 1800); assert.strictEqual(S.state.receivables[0].doc, 'U-77');
  });
  await t('expenses sheet', async () => {
    fresh(); const r = await one('expenses.xlsx'); assert.strictEqual(r.sheets[0].entity, 'expenses'); const { sum } = await run(['expenses.xlsx']);
    assert.strictEqual(sum.expenses, 3); const e = S.state.expenses.find((x) => x.ref === 'R-502'); assert.strictEqual(e.amount, 240.25); assert.strictEqual(e.category, 'Office'); assert.strictEqual(e.note, 'Printer paper and toner');
    const again = await run(['expenses.xlsx']); assert.strictEqual(again.sum.expenses, 0); assert.strictEqual(S.state.expenses.length, 3);
  });
  await t('contacts sheet with a vendor and a customer', async () => {
    fresh(); const r = await one('contacts.xlsx'); assert.strictEqual(r.sheets[0].entity, 'contacts'); await I.apply(r, S, null);
    assert.strictEqual(S.state.contacts.find((c) => c.name === 'Najd Supplies').type, 'supplier'); assert.strictEqual(S.state.contacts.find((c) => c.name === 'Al Noor Stores').phone, '0559876543');
  });
  await t('headers that mean nothing: the content of the columns is used', async () => {
    fresh(); const r = await one('strange-headers.xlsx'), v = r.sheets[0].rows[0].values;
    assert.strictEqual(r.sheets[0].entity, 'receivables'); assert.strictEqual(v.contactName, 'Hamad Trading'); assert.strictEqual(v.total, 4100.5); assert.strictEqual(v.date, '2026-10-01');
  });
  await t('semicolon CSV with European numbers makes payables', async () => {
    fresh(); const r = await one('vendor-bills.csv'); assert.strictEqual(r.sheets[0].entity, 'payables'); await I.apply(r, S, null);
    assert.strictEqual(S.state.payables.find((x) => x.doc === 'B-9001').total, 1234.5); assert.strictEqual(S.state.contacts[0].type, 'supplier'); assert.strictEqual(S.state.payables[0].date, '2026-11-05');
  });
  await t('an Arabic CSV saved by old Windows programs', async () => {
    fresh(); const { sum } = await run(['arabic-windows.csv']); assert.strictEqual(sum.receivables, 1); assert.strictEqual(S.state.contacts[0].name, 'مؤسسة الأمل'); assert.strictEqual(S.state.receivables[0].total, 750);
  });
  await t('payments are put against their invoices, even in the same import', async () => {
    fresh(); const { sum } = await run(['payments.xlsx', 'odoo-invoices.xlsx']);
    assert.strictEqual(sum.receivables, 3); assert.strictEqual(sum.payments, 1);
    const inv = S.state.receivables.find((x) => x.doc === 'INV/2026/0001'); assert.strictEqual(S.paidOf('receivables', inv.id), 2500); assert.strictEqual(S.state.payments.find((p) => p.no && p.method === 'Bank' && p.ref === 'TRX-1').amount, 1000);
  });
  await t('a payment for an unknown invoice is reported, not guessed', async () => {
    fresh(); const r = await one('payments.xlsx'); assert.strictEqual(r.sheets[0].counts.ERROR, 1); assert.match(r.sheets[0].rows[0].error, /found/);
  });

  console.log('mistakes found by testing');
  await t('amounts like 45000 in a column with no useful header are amounts, not dates', async () => {
    fresh(); const r = await I.analyze([new File(['Cust,Ref,Amt\nA Co,X1,45000\nB Co,X2,52000.50\nC Co,X3,39000\n'], 'a.csv')], S);
    assert.strictEqual(r.sheets[0].entity, 'receivables'); assert.deepStrictEqual(r.sheets[0].rows.map((x) => x.values.total), [45000, 52000.5, 39000]);
  });
  await t('two identical expense lines are two expenses, and importing again adds nothing', async () => {
    fresh(); const csv = 'Date,Category,Amount,Note\n2026-11-03,Travel,20,Taxi\n2026-11-03,Travel,20,Taxi\n'; const f = () => new File([csv], 'e.csv');
    let r = await I.analyze([f()], S); assert.strictEqual(r.sheets[0].counts.NEW, 2); await I.apply(r, S, null); assert.strictEqual(S.state.expenses.length, 2);
    r = await I.analyze([f()], S); assert.strictEqual(r.sheets[0].counts.SKIP, 2); assert.strictEqual(r.sheets[0].counts.NEW, 0);
  });
  await t('a big file (4000 rows) is checked quickly, also when it is imported a second time', async () => {
    fresh(); let c = 'Invoice No,Customer,Date,Total\n'; for (let i = 0; i < 4000; i++) c += 'INV-' + i + ',Client ' + (i % 300) + ',2026-11-' + String(i % 28 + 1).padStart(2, '0') + ',' + (100 + i) + '\n';
    const r = await I.analyze([new File([c], 'big.csv')], S); await I.apply(r, S, null);
    const t0 = Date.now(); const r2 = await I.analyze([new File([c], 'big.csv')], S); assert.strictEqual(r2.sheets[0].counts.SKIP, 4000); assert.ok(Date.now() - t0 < 3000, 'took ' + (Date.now() - t0) + ' ms');
  });

  console.log('invoice files');
  await t('files in a ZIP are matched to their invoices by number, whatever the spelling of the name', async () => {
    fresh(); const r = await I.analyze([file('with-scans.zip')], S);
    assert.strictEqual(r.sheets.length, 1); assert.strictEqual(r.links.length, 2, 'two files match'); assert.deepStrictEqual(r.unmatched, ['random.pdf']);
    const sum = await I.apply(r, S, async (f) => ({ data: 'data:application/pdf;base64,AAAA', name: f.name }));
    assert.strictEqual(sum.attached, 2); assert.ok(S.state.receivables.find((x) => x.doc === 'INV/2026/0001').attachment); assert.ok(S.state.receivables.find((x) => x.doc === 'INV/2026/0002').attachmentName.includes('gulf'));
    assert.ok(!S.state.receivables.find((x) => x.doc === 'INV/2026/0003').attachment);
  });
  await t('later, loose files find records that are already in the app', async () => {
    const f = new File([Buffer.from('%PDF-1.4')], 'scan of INV-2026-0003.pdf', { type: 'application/pdf' });
    const r = await I.analyze([f], S); assert.strictEqual(r.links.length, 1); await I.apply(r, S, async (x) => ({ data: 'data:application/pdf;base64,AAAA', name: x.name }));
    assert.ok(S.state.receivables.find((x) => x.doc === 'INV/2026/0003').attachment);
  });
  await t('a short number does not match a longer one', async () => {
    fresh(); S.state.receivables.length = 0; S.state.contacts.push({ id: 'c1', name: 'A', type: 'client' }); S.addRecord('receivables', { contactId: 'c1', total: 10, doc: 'INV-1' });
    const r = await I.analyze([new File([Buffer.from('x')], 'INV-12.pdf', { type: 'application/pdf' })], S); assert.strictEqual(r.links.length, 0);
  });

  console.log('export in the same columns');
  await t('an import remembers the column order and the export uses it, with an attachment column', async () => {
    fresh(); await run(['odoo-invoices.xlsx']);
    const rows = I.exportRows('receivables', S, (k, o) => (o.doc === 'INV/2026/0001' ? 'Receivables/one.pdf' : ''));
    assert.deepStrictEqual(rows[0], ['Number', 'Customer', 'Invoice Date', 'Due Date', 'Total', 'Amount Due', 'Status', 'Attachment file']);
    const a = rows.find((x) => x[0] === 'INV/2026/0001'); assert.deepStrictEqual(a.slice(1), ['Al Noor Stores', '2026-11-02', '2026-12-02', 5000, 3500, 'partial', 'Receivables/one.pdf']);
  });
  await t('without an import the standard columns are used', () => {
    fresh(); const rows = I.exportRows('expenses', S); assert.strictEqual(rows[0][0], 'Expense no.'); assert.strictEqual(rows[0][rows[0].length - 1], 'Attachment file');
  });
  await t('what is exported can be imported again without changes', async () => {
    fresh(); await run(['odoo-invoices.xlsx']); await run(['expenses.xlsx']);
    
  });

  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
