// Offline support: cache the app shell; voice audio is cached separately by the app.
const VERSION = 'swar-v12';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'audio.js', 'pitch.js', 'voice.js', 'notation.js',
  'raagas.json', 'curriculum.json', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('swar-') && k !== VERSION).map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});

// Network first for app files (so updates arrive), falling back to cache when offline.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache' }).then((res) => { // always check GitHub for a newer copy
      const copy = res.clone();
      caches.open(VERSION).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
