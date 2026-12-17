/* Voice search matching: names found however they are spoken or typed. node test/voice.test.js */
'use strict';
const assert = require('node:assert'); const V = require('../www/js/voice.js');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok   ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ' -> ' + e.message); } };
t('case, punctuation and extra spaces do not matter', () => { assert.ok(V.matches('Al Noor Stores', 'al  noor')); assert.ok(V.matches('Al-Noor Stores INV/2026/0001', 'NOOR, inv 2026')); assert.ok(!V.matches('Al Noor Stores', 'gulf')); });
t('word order does not matter, an empty search shows everything', () => { assert.ok(V.matches('Gulf Packaging Co', 'packaging gulf')); assert.ok(V.matches('anything', '')); });
t('accents are ignored', () => assert.ok(V.matches('Café Müller', 'cafe muller')));
t('Arabic letter variants and marks are ignored', () => { assert.ok(V.matches('مؤسسة النور', 'موسسه النور') || V.matches('مؤسسة النور', 'مؤسسه النور')); assert.ok(V.matches('أحمد', 'احمد')); assert.ok(V.matches('إبراهيم', 'ابراهيم')); assert.ok(V.matches('مُحَمَّد', 'محمد')); });
t('Urdu and Arabic spellings of the same letters match (ی/ي, ک/ك, ہ/ه)', () => { assert.ok(V.matches('علي', 'علی')); assert.ok(V.matches('كريم', 'کریم')); assert.ok(V.matches('شركة', 'شرکہ')); });
t('Arabic-Indic digits match Latin digits', () => { assert.ok(V.matches('INV-102', 'inv ١٠٢')); assert.ok(V.matches('فاتورة ١٠٢', 'فاتورة 102')); });
t('spoken text with a full stop at the end is cleaned before searching', () => assert.ok(V.matches('Riyadh Mart', 'Riyadh Mart.')));
t('the phone number can be found too', () => assert.ok(V.matches('Riyadh Mart 0501234567', '0501234567')));
t('voice listening reports when the browser cannot do it', async () => { try { await V.listen('en'); assert.fail('should reject'); } catch (e) { assert.match(e.message, /not available/); } });
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
