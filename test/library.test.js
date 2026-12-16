/* Help library and what's new: complete lessons, existing videos, translated text, once-only notices. node test/library.test.js */
'use strict';
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const WWW = path.join(__dirname, '..', 'www');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok   ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ' -> ' + e.message); } };
const mem = {}; globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const L = require('../www/js/library.js');
/* the dictionaries, read the way the browser does */
const dict = {}; global.I18n = { add: (l, d) => { dict[l] = d; } }; eval(fs.readFileSync(path.join(WWW, 'js', 'i18n-data.js'), 'utf8'));
t('every lesson has a title, an icon, steps and a screen to open', () => L.LESSONS.forEach((l) => { assert.ok(l.id && l.icon && l.title && l.go, l.id); assert.ok(l.steps.length >= 2, l.id + ' steps'); }));
t('lesson ids are unique, and every release points to a lesson', () => { const ids = L.LESSONS.map((l) => l.id); assert.strictEqual(new Set(ids).size, ids.length); L.RELEASES.forEach((r) => assert.ok(L.lesson(r.lesson), r.id + ' -> ' + r.lesson)); assert.strictEqual(new Set(L.RELEASES.map((r) => r.id)).size, L.RELEASES.length); });
t('releases are newest first', () => { for (let i = 1; i < L.RELEASES.length; i++) assert.ok(L.RELEASES[i - 1].date >= L.RELEASES[i].date, L.RELEASES[i].id); });
t('every video named in a lesson exists in www/videos and is not empty', () => L.LESSONS.filter((l) => l.video).forEach((l) => { const f = path.join(WWW, l.video); assert.ok(fs.existsSync(f), l.video + ' is missing'); assert.ok(fs.statSync(f).size > 20000, l.video + ' is too small'); }));
t('every sentence of the library has an Urdu and an Arabic translation', () => {
  const texts = []; L.LESSONS.forEach((l) => { texts.push(l.title); l.steps.forEach((s) => texts.push(s)); }); L.RELEASES.forEach((r) => { texts.push(r.title); texts.push(r.text); });
  ['Help library', "What's new", 'Lessons', 'Try it now', '🎉 New in LedgerFlow', 'Open the Help library'].forEach((x) => texts.push(x));
  const miss = []; texts.forEach((x) => ['ur', 'ar'].forEach((l) => { if (!dict[l][x]) miss.push(l + ': ' + x.slice(0, 50)); })); assert.deepStrictEqual(miss, []);
});
t('a brand-new person is not shown history; their first run just remembers the newest release', () => { Object.keys(mem).forEach((k) => delete mem[k]); L.legacyStart(false); L.firstRun(); assert.deepStrictEqual(L.unseen(), []); });
t('someone who used the app before sees the newest releases once', () => { Object.keys(mem).forEach((k) => delete mem[k]); L.legacyStart(true); L.firstRun(); assert.strictEqual(L.unseen().length, 3); L.markSeen(); assert.deepStrictEqual(L.unseen(), []); });
t('a new release added on top is announced once to people who had seen the older ones', () => { Object.keys(mem).forEach((k) => delete mem[k]); localStorage.setItem('lf_seen_release', L.RELEASES[2].id); assert.deepStrictEqual(L.unseen().map((r) => r.id), [L.RELEASES[0].id, L.RELEASES[1].id]); L.markSeen(); assert.strictEqual(L.unseen().length, 0); });
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
