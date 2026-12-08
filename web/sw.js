// Çevrimdışı kabuk. Yalnız arayüz dosyaları önbelleğe girer; /api, /img ve /oauth/ (geri çağırma adresi kod + state taşır) yanıtlarına hiç dokunulmaz.
const CACHE = 'kumru-shell-v4';
const SHELL = ['/', '/css/tokens.css', '/css/app.css', '/js/boot.js', '/js/app.js', '/js/dom.js', '/js/icons.js', '/js/api.js', '/js/i18n.js', '/js/store.js', '/js/ui.js',
  '/js/actions.js', '/js/thread.js', '/js/compose.js', '/js/settings.js', '/js/ai.js', '/js/palette.js', '/js/select.js', '/js/tools.js', '/js/notify.js', '/js/oauth.js', '/manifest.webmanifest', '/icons/kumru.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/oauth/') || u.pathname === '/img') return;
  // Önce ağ (güncel sürüm), ağ yoksa önbellekteki kabuk.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/'))));
});
// Bildirime dokununca açık Kumru penceresi öne gelir ve ilgili konuşma açılır.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const thread = e.notification.data?.thread;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    if (cs[0]) { cs[0].postMessage({ kumruOpen: thread }); return cs[0].focus(); }
    return self.clients.openWindow(thread ? `/#/all?t=${thread}` : '/');
  }));
});
