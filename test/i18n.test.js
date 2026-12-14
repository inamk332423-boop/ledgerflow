/* Languages: the dictionaries line up, templates work, and the screen text really switches. */
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
global.window = global;
const R = path.join(__dirname, '..', 'www', 'js');
eval(fs.readFileSync(path.join(R, 'i18n.js'), 'utf8')); eval(fs.readFileSync(path.join(R, 'i18n-data.js'), 'utf8'));
let n = 0; const ok = (name, fn) => { try { fn(); n++; console.log('ok -', name); } catch (e) { console.error('FAIL -', name, '\n', e.message); process.exitCode = 1; } };

const data = fs.readFileSync(path.join(R, 'i18n-data.js'), 'utf8');
const grab = (l) => { const m = new RegExp("I18n\\.add\\('" + l + "', (\\{[\\s\\S]*?\\})\\);\\n").exec(data); return JSON.parse(m[1]); };
const ur = grab('ur'), ar = grab('ar');
const ph = (s) => (s.match(/\{\d+\}/g) || []).sort().join(',');

ok('Urdu and Arabic cover the same sentences', () => assert.deepStrictEqual(Object.keys(ur).sort(), Object.keys(ar).sort()));
ok('every translation is filled in and keeps its {0} placeholders', () => {
  for (const k of Object.keys(ur)) {
    assert.ok(ur[k] && ar[k], 'empty: ' + k);
    assert.strictEqual(ph(ur[k]), ph(k), 'Urdu placeholders: ' + k);
    assert.strictEqual(ph(ar[k]), ph(k), 'Arabic placeholders: ' + k);
  }
});
ok('Urdu and Arabic really are in their own scripts', () => {
  for (const k of Object.keys(ur)) { if (!/[A-Za-z]{4}/.test(k) || /^(Excel|CSV|LedgerFlow|Language)/.test(k)) continue; assert.ok(/[؀-ۿ]/.test(ur[k]), 'Urdu: ' + k); assert.ok(/[؀-ۿ]/.test(ar[k]), 'Arabic: ' + k); }
});
ok('English stays as written', () => { I18n.set('en'); assert.strictEqual(I18n.t('Save payment'), 'Save payment'); assert.strictEqual(I18n.dir, 'ltr'); });
ok('Arabic and Urdu translate and run right to left', () => {
  I18n.set('ar'); assert.strictEqual(I18n.t('Save payment'), 'حفظ الدفعة'); assert.strictEqual(I18n.dir, 'rtl');
  I18n.set('ur'); assert.strictEqual(I18n.t('Save payment'), 'ادائیگی محفوظ کریں'); assert.strictEqual(I18n.dir, 'rtl');
});
ok('sentences with names and numbers are translated around them', () => {
  I18n.set('ar'); assert.strictEqual(I18n.t('Welcome, Sara Ahmed'), 'مرحباً، Sara Ahmed');
  assert.strictEqual(I18n.t('Block Omar Khan? They will not be able to sign in.'), 'حظر Omar Khan؟ لن يستطيع تسجيل الدخول.');
  I18n.set('ur'); assert.strictEqual(I18n.t('Welcome, Sara Ahmed'), 'خوش آمدید، Sara Ahmed');
  assert.ok(I18n.t('Hello Ali, this is a friendly reminder from My Co: SAR 1,000 is pending on INV-0001. Thank you.').includes('INV-0001'));
});
ok('parts of a sentence are translated inside the template', () => {
  I18n.set('ar'); assert.strictEqual(I18n.t('INV-0001 · 2026-12-14 · Bank'), 'INV-0001 · 2026-12-14 · بنك');
});
ok('leading and trailing spaces are kept; unknown text and names stay as they are', () => {
  I18n.set('ar'); assert.strictEqual(I18n.t('  Cash '), '  نقداً ');
  assert.strictEqual(I18n.t('Al Noor Stores'), 'Al Noor Stores');
});
ok('the picker offers the three languages', () => { I18n.set('ur'); const h = I18n.picker(); for (const l of ['en', 'ur', 'ar']) assert.ok(h.includes('data-lang="' + l + '"')); assert.ok(/langbtn on" data-lang="ur"/.test(h)); });
console.log(n + ' passed');
