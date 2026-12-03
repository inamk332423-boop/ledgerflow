/* Unique PIN rules for the team (runs the real store.js with a fake browser): node test/pins.test.js */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert');

const mem = {};
const win = {};
const ctx = vm.createContext({
  window: win, document: { addEventListener() {}, getElementById: () => null }, navigator: {}, console, Date, Math, JSON, Number, String, Object, Array, Promise, Error, RegExp, Set, Map, setTimeout, clearTimeout,
  localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'store.js'), 'utf8'), ctx);
const S = win.S;
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); } };
const refuses = (fn, re) => assert.throws(fn, (e) => re.test(e.message));

S.loadSample(); /* admin 1234, Ahmed 1111, Fatima 2222 */
const team = S.state.team, ahmed = team.find((x) => x.name === 'Ahmed Hassan'), fatima = team.find((x) => x.name === 'Fatima Zahra');
S.signIn('admin', '1234');

console.log('Admin creates and resets PINs');
t('a new person cannot reuse a staff PIN (and the admin is told who has it)', () => refuses(() => S.addMember('A', 'member', '1111', 'sales'), /already used by Ahmed Hassan/));
t('a new person cannot reuse the admin PIN', () => refuses(() => S.addMember('A', 'member', '1234', 'sales'), /already used by Admin/));
t('resetting someone to a PIN another person has is refused', () => refuses(() => S.setPin(fatima.id, '1111'), /already used by Ahmed/));
t('keeping your own PIN when resetting is fine', () => S.setPin(fatima.id, '2222'));
t('a different PIN works', () => { S.addMember('New Guy', 'member', '3333', 'sales'); });
t('a blocked person still owns their PIN', () => { S.setBlocked(ahmed.id, true); refuses(() => S.addMember('B', 'member', '1111', 'sales'), /already used/); S.setBlocked(ahmed.id, false); });
t('"suggest a free PIN" is never taken, and stays the requested length', () => {
  for (let i = 0; i < 50; i++) { const p = S.freePin(4); assert.match(p, /^\d{4}$/); S.addMember('P' + i, 'member', p, 'sales'); }
  assert.match(S.freePin(6), /^\d{6}$/);
});
t('the length is limited to 4 to 6 digits', () => { assert.strictEqual(S.freePin(2).length, 4); assert.strictEqual(S.freePin(9).length, 6); });

console.log('Staff change their own PIN');
S.signOut(); S.signIn(fatima.id, '2222');
t('staff get a plain message and cannot learn whose PIN it is', () => refuses(() => S.changeOwnPin('2222', '1234'), /^Choose a different PIN\.$/));
t('staff can pick a free PIN', () => S.changeOwnPin('2222', '7391'));
t('staff can "change" to the PIN they already have', () => S.changeOwnPin('7391', '7391'));
t('the new PIN really signs in', () => { S.signOut(); S.signIn(fatima.id, '7391'); });

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
