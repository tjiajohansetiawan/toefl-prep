// Service worker: cache-first so the app runs fully offline after first load.
// Bump VERSION whenever any app file or bundled content changes.
const VERSION = 'toefl-v2.0.0';
const ASSETS = [
  './', 'index.html', 'app.css', 'app.js', 'db.js', 'grading.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png',
  'content/vocab.json', 'content/reading.json', 'content/writing.json',
  'content/cwords.json', 'content/build.json', 'content/listening.json', 'content/speaking.json'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
      // Cache same-origin responses picked up later (e.g. new content files).
      if (res.ok && new URL(e.request.url).origin === location.origin) {
        const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match('index.html')))
  );
});
