/* LedgerFlow service worker: the app opens instantly and works with no internet. */
const CACHE = 'ledgerflow-v7';          /* app files: replaced on every release */
const VENDOR = 'ledgerflow-vendor-v1';  /* the receipt-reading engine: big, never changes, kept between releases */
const SHELL = ['./', 'index.html', 'offline.html', 'css/app.css', 'js/store.js', 'js/live.js', 'js/sync.js', 'js/scan.js', 'js/pwa.js', 'js/account.js', 'js/app.js', 'manifest.webmanifest', 'img/sar.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
const HEAVY = ['vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js', 'vendor/tesseract/tesseract-core-lstm.wasm.js', 'vendor/tesseract/lang/eng.traineddata'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    await (await caches.open(CACHE)).addAll(SHELL);
    const v = await caches.open(VENDOR);
    await Promise.allSettled(HEAVY.map((u) => v.match(u).then((hit) => hit || v.add(u)))); /* a failure here must not block the install */
  })());
});
/* no skipWaiting here: a new version waits until the page asks for it (the "Update" button) or the app is closed */
self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE && x !== VENDOR).map((x) => caches.delete(x)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  /* never touch anything that is not a plain read of this app's own files: the sync server, other sites, uploads */
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.includes('/vendor/')) { /* cache first: these files never change */
    e.respondWith(caches.open(VENDOR).then((c) => c.match(req).then((hit) => hit || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }))));
    return;
  }
  /* network first, but on a slow or missing connection fall back to the saved copy after 3 seconds */
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fresh = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; });
    try {
      return await Promise.race([fresh, new Promise((_, no) => setTimeout(() => no(new Error('slow')), 3000))]);
    } catch (err) {
      fresh.catch(() => {}); /* the late answer still refreshes the saved copy */
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('index.html')) || (await cache.match('offline.html'));
      return Response.error();
    }
  })());
});
