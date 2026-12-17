/* Service worker behaviour test (offline use, caching rules): node test/sw.test.js */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert');

const ORIGIN = 'https://app.example.com';
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); } };

function makeWorld(net) {
  const stores = new Map(), listeners = {};
  const key = (r) => (typeof r === 'string' ? new URL(r, ORIGIN + '/').href : r.url);
  const mkCache = (name) => { const m = stores.get(name) || stores.set(name, new Map()).get(name); return {
    match: async (r, o) => { const k = key(r); if (m.has(k)) return m.get(k).clone(); if (o && o.ignoreSearch) { const base = k.split('?')[0]; for (const [kk, v] of m) if (kk.split('?')[0] === base) return v.clone(); } },
    put: async (r, res) => { m.set(key(r), res); },
    add: async (r) => { const res = await net(new Request(key(r))); if (!res.ok) throw new Error('bad ' + key(r)); m.set(key(r), res); },
    addAll: async (list) => { for (const r of list) await mkCache(name).add(r); },
    keys: async () => [...m.keys()].map((u) => ({ url: u }))
  }; };
  const caches = { open: async (n) => mkCache(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n),
    match: async (r) => { for (const n of stores.keys()) { const h = await mkCache(n).match(r); if (h) return h; } } };
  const self = { addEventListener: (n, f) => { listeners[n] = f; }, location: new URL(ORIGIN + '/sw.js'), clients: { claim: async () => {} }, registration: { scope: ORIGIN + '/' }, skipWaiting: () => { self.skipped = true; } };
  const ctx = vm.createContext({ self, caches, fetch: net, Response, Request, URL, Promise, setTimeout, clearTimeout, location: self.location, Error, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'www', 'sw.js'), 'utf8'), ctx);
  const event = (extra) => { let p; return Object.assign({ waitUntil: (x) => { p = x; }, respondWith: (x) => { p = x; p.responded = true; }, done: () => p }, extra); };
  const doFetch = async (url, opts) => { const e = event({ request: Object.assign({ url: ORIGIN + url, method: 'GET', mode: 'cors' }, opts) }); listeners.fetch(e); return e.done() ? { handled: true, res: await e.done() } : { handled: false }; };
  return { stores, caches, listeners, event, doFetch, self };
}
const ok = (body, type) => new Response(body, { status: 200, headers: { 'content-type': type || 'text/plain' } });

(async () => {
  console.log('Files shared from WhatsApp');
  await t('a shared file is kept and the app opens to offer it', async () => {
    const w = makeWorld(async () => ok('x'));
    const fd = new FormData(); fd.append('files', new File(['hello'], 'bill 1.txt', { type: 'text/plain' }));
    const req = new Request(ORIGIN + '/share-target', { method: 'POST', body: fd });
    const e = w.event({ request: req }); w.listeners.fetch(e);
    const res = await e.done();
    assert.strictEqual(res.status, 303); assert.ok(res.headers.get('location').endsWith('/index.html?shared=1'));
    const kept = w.stores.get('ledgerflow-share'); assert.strictEqual(kept.size, 1);
    const hit = [...kept.values()][0]; assert.strictEqual(decodeURIComponent(hit.headers.get('X-Name')), 'bill 1.txt'); assert.strictEqual(await hit.text(), 'hello');
  });
  await t('the shared files survive an app update', async () => {
    const w = makeWorld(async () => ok('x'));
    for (const n of ['ledgerflow-v1', 'ledgerflow-share']) await w.caches.open(n);
    const e = w.event(); w.listeners.activate(e); await e.done();
    assert.ok(w.stores.has('ledgerflow-share')); assert.ok(!w.stores.has('ledgerflow-v1'));
  });

  console.log('Install and update');
  await t('installs the app files and the receipt reader into separate caches', async () => {
    const w = makeWorld(async (r) => ok('file:' + new URL(r.url).pathname));
    const e = w.event(); w.listeners.install(e); await e.done();
    assert.ok(w.stores.get('ledgerflow-v21').has(ORIGIN + '/index.html'));
    assert.ok(w.stores.get('ledgerflow-v21').has(ORIGIN + '/js/app.js'));
    assert.ok(w.stores.get('ledgerflow-vendor-v1').has(ORIGIN + '/vendor/tesseract/lang/eng.traineddata'));
  });
  await t('a failed download of the heavy reader does not stop the install', async () => {
    const w = makeWorld(async (r) => (r.url.includes('/vendor/') ? new Response('', { status: 404 }) : ok('x')));
    const e = w.event(); w.listeners.install(e); await e.done();
    assert.ok(w.stores.get('ledgerflow-v21').has(ORIGIN + '/index.html'));
  });
  await t('a missing app file does stop the install (so a broken release never goes live)', async () => {
    const w = makeWorld(async (r) => (r.url.endsWith('/js/app.js') ? new Response('', { status: 404 }) : ok('x')));
    const e = w.event(); w.listeners.install(e); await assert.rejects(e.done());
  });
  await t('a new version waits until the page asks for it', async () => {
    const w = makeWorld(async () => ok('x')); const e = w.event(); w.listeners.install(e); await e.done();
    assert.ok(!w.self.skipped); w.listeners.message({ data: 'SKIP_WAITING' }); assert.ok(w.self.skipped);
  });
  await t('activation removes old app caches but keeps the receipt reader', async () => {
    const w = makeWorld(async () => ok('x'));
    for (const n of ['ledgerflow-v1', 'ledgerflow-v4', 'ledgerflow-v21', 'ledgerflow-vendor-v1']) await w.caches.open(n);
    const e = w.event(); w.listeners.activate(e); await e.done();
    assert.deepStrictEqual([...w.stores.keys()].sort(), ['ledgerflow-v21', 'ledgerflow-vendor-v1']);
  });

  console.log('What it must leave alone');
  const w0 = makeWorld(async () => ok('x'));
  await t('never handles the sync server (/api/)', async () => assert.strictEqual((await w0.doFetch('/api/state?since=1')).handled, false));
  await t('never handles other websites', async () => assert.strictEqual((await w0.doFetch('', { url: 'https://other.example.org/api/x' })).handled, false));
  await t('never handles POST', async () => assert.strictEqual((await w0.doFetch('/index.html', { method: 'POST' })).handled, false));

  console.log('Working offline');
  await t('online: serves the live file and refreshes the saved copy', async () => {
    const w = makeWorld(async () => ok('fresh')); const r = (await w.doFetch('/js/app.js')).res;
    assert.strictEqual(await r.text(), 'fresh'); await new Promise((x) => setTimeout(x, 20));
    assert.ok(w.stores.get('ledgerflow-v21').has(ORIGIN + '/js/app.js'));
  });
  await t('offline: opening the app (navigation) shows the saved app, not an error', async () => {
    let up = true; const w = makeWorld(async (r) => { if (!up) throw new TypeError('offline'); return ok('<html>app</html>', 'text/html'); });
    const e = w.event(); w.listeners.install(e); await e.done(); up = false;
    const r = (await w.doFetch('/index.html?source=pwa', { mode: 'navigate' })).res;
    assert.strictEqual(await r.text(), '<html>app</html>');
    const r2 = (await w.doFetch('/some/other/page', { mode: 'navigate' })).res;
    assert.strictEqual(await r2.text(), '<html>app</html>');
  });
  await t('offline: scripts and styles come from the saved copy', async () => {
    let up = true; const w = makeWorld(async (r) => { if (!up) throw new TypeError('offline'); return ok('js:' + new URL(r.url).pathname); });
    const e = w.event(); w.listeners.install(e); await e.done(); up = false;
    assert.strictEqual(await (await w.doFetch('/js/app.js')).res.text(), 'js:/js/app.js');
  });
  await t('offline: the receipt reader is served from its own cache', async () => {
    let up = true; const w = makeWorld(async (r) => { if (!up) throw new TypeError('offline'); return ok('wasm'); });
    const e = w.event(); w.listeners.install(e); await e.done(); up = false;
    assert.strictEqual(await (await w.doFetch('/vendor/tesseract/tesseract-core-lstm.wasm.js')).res.text(), 'wasm');
  });
  await t('a slow connection falls back to the saved copy after 3 seconds', async () => {
    let slow = false; const w = makeWorld(async () => (slow ? new Promise((r) => setTimeout(() => r(ok('late')), 4500)) : ok('saved')));
    const e = w.event(); w.listeners.install(e); await e.done(); slow = true;
    const t0 = Date.now(); const r = (await w.doFetch('/js/app.js')).res;
    assert.strictEqual(await r.text(), 'saved'); assert.ok(Date.now() - t0 >= 2900 && Date.now() - t0 < 4000, 'took ' + (Date.now() - t0));
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
