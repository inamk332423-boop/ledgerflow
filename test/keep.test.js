/* Keep me logged in / one-time login decisions. node test/keep.test.js */
'use strict';
const assert = require('node:assert');
const mk = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok   ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ' -> ' + e.message); } };
const fresh = () => { globalThis.localStorage = mk(); globalThis.sessionStorage = mk(); delete require.cache[require.resolve('../www/js/keep.js')]; return require('../www/js/keep.js'); };
t('someone who logged in before this existed keeps the old behaviour (PIN pad)', () => { const { Keep } = fresh(); assert.strictEqual(Keep.mode(), 'legacy'); assert.strictEqual(Keep.startup(true, false), 'pad'); assert.strictEqual(Keep.relock(false), true); });
t('ticked: opens straight in next time, and is not locked again after being away', () => { const { Keep } = fresh(); Keep.set(true); Keep.mark(); assert.strictEqual(Keep.mode(), 'keep'); assert.strictEqual(Keep.startup(true, false), 'resume'); assert.strictEqual(Keep.relock(false), false); });
t('ticked with a face lock: the face is asked first, also after being away', () => { const { Keep } = fresh(); Keep.set(true); assert.strictEqual(Keep.startup(true, true), 'face'); assert.strictEqual(Keep.relock(true), true); });
t('not ticked: fine during this session, forgotten at the next fresh start', () => {
  const { Keep } = fresh(); Keep.set(false); Keep.mark(); assert.strictEqual(Keep.startup(true, false), 'pad'); assert.strictEqual(Keep.relock(false), true);
  globalThis.sessionStorage = mk(); /* the app was closed and opened again */ assert.strictEqual(Keep.startup(true, false), 'forget');
});
t('no stored login: nothing to decide', () => { const { Keep } = fresh(); assert.strictEqual(Keep.startup(false, true), 'none'); });
t('face lock is off until it is turned on, and can be turned off', () => { const { Bio } = fresh(); assert.strictEqual(Bio.enabled(), false); localStorage.setItem('lf_bio', JSON.stringify({ mode: 'web', user: 'u1', id: 'x' })); assert.strictEqual(Bio.enabled(), true); assert.strictEqual(Bio.userId(), 'u1'); Bio.disable(); assert.strictEqual(Bio.enabled(), false); });
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
