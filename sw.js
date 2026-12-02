// Offline support: precache every file the game needs, serve cache-first.
// Bump VERSION whenever any file changes so clients pick up the update.
const VERSION = 'kolonizer-v2';
const FILES = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/engine/constants.js',
  './src/engine/rng.js',
  './src/engine/geometry.js',
  './src/engine/game.js',
  './src/ai/evaluate.js',
  './src/ai/levels.js',
  './src/ai/ratings.js',
  './src/ai/bot.js',
  './src/ai/driver.js',
  './src/ui/app.js',
  './src/ui/worker.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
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
      if (res.ok && new URL(e.request.url).origin === location.origin) {
        const copy = res.clone();
        caches.open(VERSION).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
