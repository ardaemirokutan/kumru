// Çevrimdışı kabuk. Yalnız arayüz dosyaları önbelleğe girer; /api ve /img yanıtlarına hiç dokunulmaz.
const CACHE = 'kumru-shell-v1';
const SHELL = ['/', '/css/tokens.css', '/css/app.css', '/js/boot.js', '/js/app.js', '/js/dom.js', '/js/icons.js', '/js/api.js', '/js/i18n.js', '/js/store.js', '/js/ui.js',
  '/js/actions.js', '/js/thread.js', '/js/compose.js', '/js/settings.js', '/js/ai.js', '/js/palette.js', '/manifest.webmanifest', '/icons/kumru.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname === '/img') return;
  // Önce ağ (güncel sürüm), ağ yoksa önbellekteki kabuk.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/'))));
});
