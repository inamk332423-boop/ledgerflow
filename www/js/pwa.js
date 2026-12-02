/* Makes LedgerFlow behave like an installed app: install help, update button, offline notice, protected storage. */
(function () {
  'use strict';
  const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); /* the Android app file needs none of this */
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferred = null, persisted = null;

  /* ---- install ---- */
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', () => { deferred = null; });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pwa="install"]');
    if (!b || !deferred) return;
    deferred.prompt(); deferred.userChoice.finally(() => { deferred = null; const c = document.getElementById('pwa-card'); if (c) c.remove(); });
  });
  function card() {
    if (native) return '';
    if (standalone()) return '<div class="card pwa" id="pwa-card"><b>✅ Installed</b><small>You are using LedgerFlow as an app.' + (persisted === false ? ' This phone may clear saved data if storage runs low, so keep Live Sync connected.' : '') + '</small></div>';
    if (deferred) return '<div class="card pwa" id="pwa-card"><b>Install LedgerFlow</b><small>Opens full screen from your home screen and works offline.</small><button class="btn" data-pwa="install">Install app</button></div>';
    if (ios) return '<div class="card pwa" id="pwa-card"><b>Install on this iPhone</b><small>In Safari tap <b>Share</b> (the square with an arrow), then <b>Add to Home Screen</b>, then <b>Add</b>. Chrome on iPhone cannot install apps.</small></div>';
    return '<div class="card pwa" id="pwa-card"><b>Install LedgerFlow</b><small>Open the browser menu (⋮) and tap <b>Install app</b> or <b>Add to Home screen</b>.</small></div>';
  }

  /* ---- offline notice ---- */
  function bar(id, html) {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement('div'); el.id = id; el.className = 'pwabar'; document.body.appendChild(el); }
    el.innerHTML = html; el.hidden = false; return el;
  }
  function netState() {
    const off = document.getElementById('pwa-offline');
    if (navigator.onLine) { if (off) off.hidden = true; document.body.classList.remove('offline'); return; }
    bar('pwa-offline', 'Offline. Your work is saved on this phone and is sent when you are back online.'); document.body.classList.add('offline');
  }
  window.addEventListener('online', netState); window.addEventListener('offline', netState);

  /* ---- service worker, with an Update button when a new version is ready ---- */
  function register() {
    if (native || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
    let reloading = false;
    const had = !!navigator.serviceWorker.controller; /* on the very first visit the worker takes over without any update, so no reload */
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had || reloading) return; reloading = true; location.reload(); });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      const ready = (w) => bar('pwa-update', 'A new version is ready. <button type="button" id="pwa-update-btn">Update</button>').querySelector('button').addEventListener('click', () => { w.postMessage('SKIP_WAITING'); });
      if (reg.waiting && navigator.serviceWorker.controller) ready(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ready(w); });
      });
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
  }

  /* ---- ask the phone not to clear our saved data ---- */
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then((ok) => { persisted = ok; }).catch(() => {});

  netState(); register();
  window.PWA = { card, isStandalone: standalone };
})();
