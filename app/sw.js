// Offline shell. Bump VERSION on every release, or iPads keep the old files.
const VERSION = 'ink-twice-1';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png', 'js/main.js',
  ...['geometry', 'ink', 'select', 'model', 'camera', 'render'].map((f) => `js/core/${f}.js`),
  ...['store', 'backup', 'seed'].map((f) => `js/data/${f}.js`),
  ...['editor', 'input', 'library', 'kit', 'icons', 'platform'].map((f) => `js/ui/${f}.js`)];

self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const font = /fonts\.(googleapis|gstatic)\.com$/.test(new URL(e.request.url).hostname);
  if (!font && !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: !font }).then((hit) => hit ?? fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return r;
  })));
});
