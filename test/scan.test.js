/* Receipt reading and WhatsApp number tests: node test/scan.test.js */
'use strict';
const assert = require('node:assert');
const { findAmount, findDate, findDocNo, waNumber } = require('../www/js/scan.js');
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); } };

console.log('WhatsApp numbers');
const wa = [
  ['0501234567', '966501234567'], ['501234567', '966501234567'], ['+966501234567', '966501234567'], ['+966 50 123 4567', '966501234567'],
  ['00966501234567', '966501234567'], ['+966 (0)50 123 4567', '966501234567'], ['+966 0501234567', '966501234567'], ['966501234567', '966501234567'],
  ['050-123-4567', '966501234567'], ['  +966-50-123-4567 ', '966501234567'], ['+971501234567', '971501234567'], ['+44 7911 123456', '447911123456']
];
wa.forEach(([i, o]) => t(JSON.stringify(i) + ' -> ' + o, () => assert.strictEqual(waNumber(i), o)));
['', '   ', 'abc', '12345', '+966 123', '0501'].forEach((i) => t('rejects ' + JSON.stringify(i), () => assert.strictEqual(waNumber(i), '')));
t('uses another default country code', () => assert.strictEqual(waNumber('0501234567', '971'), '971501234567'));

console.log('Amount on a receipt');
const shop = 'AL NOOR MART\nVAT No 300012345600003\nTel 0112345678\nDate 02/12/2026 14:35\nMilk 2 x 5.50 11.00\nBread 3.00\nSubtotal 14.00\nVAT 15% 2.10\nTOTAL 16.10\nCash 20.00\nChange 3.90';
t('picks TOTAL, not subtotal, VAT or cash', () => assert.deepStrictEqual(findAmount(shop), { value: 16.1, sure: true }));
t('Grand Total with thousands comma', () => assert.strictEqual(findAmount('Item 1,000.00\nTax 150.00\nGrand Total 1,150.00 SAR').value, 1150));
t('amount on the next line', () => assert.strictEqual(findAmount('Total Amount Due\n275.50').value, 275.5));
t('whole-riyal total', () => assert.strictEqual(findAmount('Taxi fare\nTotal 45\nThank you').value, 45));
t('no total word: largest decimal, marked as a guess', () => { const r = findAmount('Fuel 91\nLitres 30.00\nSAR 69.30'); assert.strictEqual(r.value, 69.3); assert.strictEqual(r.sure, false); });
t('nothing readable', () => assert.strictEqual(findAmount('hello world'), null));
t('empty', () => assert.strictEqual(findAmount(''), null));

console.log('Date and number on a receipt');
t('dd/mm/yyyy', () => assert.strictEqual(findDate(shop, '2026-12-02'), '2026-12-02'));
t('yyyy-mm-dd', () => assert.strictEqual(findDate('Printed 2026-11-30 10:00', '2026-12-02'), '2026-11-30'));
t('future dates are ignored', () => assert.strictEqual(findDate('01/01/2030', '2026-12-02'), ''));
t('impossible dates are ignored', () => assert.strictEqual(findDate('31/02/2026', '2026-12-02'), ''));
t('invoice number', () => assert.strictEqual(findDocNo('Tax Invoice No: INV-20391\nTotal 5.00'), 'INV-20391'));
t('no invoice number', () => assert.strictEqual(findDocNo('Total 5.00'), ''));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
