// Offline shell. Bump VERSION on every release, or iPads keep the old files.
const VERSION = 'ink-twice-25';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png', 'js/main.js',
  ...['geometry', 'ink', 'objects', 'text', 'shapes', 'search', 'sound', 'sync', 'check', 'select', 'model', 'camera', 'render', 'colour', 'pdf-path'].map((f) => `js/core/${f}.js`),
  ...['store', 'backup', 'seed', 'zip', 'files', 'pdf', 'export', 'search', 'recognise', 'sound', 'sync'].map((f) => `js/data/${f}.js`),
  ...['editor', 'input', 'library', 'kit', 'icons', 'art', 'platform', 'files', 'backdrop', 'pictures', 'ruler', 'find', 'sound', 'account', 'viewer', 'tabs'].map((f) => `js/ui/${f}.js`),
  'vendor/gabarito/gabarito-latin.woff2', 'vendor/gabarito/gabarito-latin-ext.woff2', 'vendor/kalam/kalam-400.woff2', 'vendor/kalam/kalam-700.woff2', 'vendor/pdf-lib/pdf-lib.esm.min.js', ...['pdf.min.mjs', 'pdf.worker.min.mjs', 'pdf.renderer.min.mjs', 'wasm/jbig2.wasm', 'wasm/openjpeg.wasm', 'wasm/qcms_bg.wasm', 'iccs/CGATS001Compat-v2-micro.icc',
    ...['Dingbats', 'Fixed', 'FixedBold', 'FixedBoldItalic', 'FixedItalic', 'Serif', 'SerifBold', 'SerifBoldItalic', 'SerifItalic', 'Symbol'].map((f) => `standard_fonts/Foxit${f}.pfb`),
    ...['Bold', 'BoldItalic', 'Italic', 'Regular'].map((f) => `standard_fonts/LiberationSans-${f}.ttf`)].map((f) => 'vendor/pdfjs/' + f)];
// shortcut: the 168 character maps in vendor/pdfjs/cmaps are cached when first used, so some Chinese, Japanese and
// Korean PDFs need the network once. Add them here if that bites.

// A new version waits until the app is closed, or until its one open page asks for it and then reloads. Taking over sooner gives a page half old files, half new.
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL))));
self.addEventListener('message', (e) => {
  if (e.data === 'update') e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => (open.length > 1 ? e.source.postMessage('others') : self.skipWaiting())));
});
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (!e.request.url.startsWith(self.registration.scope) || /^(api|files)\//.test(e.request.url.slice(self.registration.scope.length))) return; // an answer from the server is never kept
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ?? fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return r;
  })));
});
