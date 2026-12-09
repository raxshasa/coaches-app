// Service worker: lets the installed app open with no signal.
// Network first for the app's own files (so a deploy shows up straight away), the cached copy when offline.
// /api/ is never cached.
const CACHE = 'u7-v3';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/store.js', '/seed.json', '/icons/icon.svg', '/icons/icon-192-v2.png', '/manifest.webmanifest',
  '/fonts/big-shoulders.woff2', '/fonts/barlow-400.woff2', '/fonts/barlow-500.woff2', '/fonts/barlow-600.woff2', '/fonts/barlow-700.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('/index.html')))
  );
});
