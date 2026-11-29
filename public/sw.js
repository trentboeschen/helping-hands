// Caches the app shell so the board opens instantly and still shows when the
// Wi-Fi drops. API calls always go to the network; check-offs made while
// offline wait in the page's outbox (see assets/js/api.js).
//
// Bump VERSION whenever you change a file in SHELL.
const VERSION = 'hh-v8';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'assets/app.css',
  'assets/js/app.js',
  'assets/js/api.js',
  'assets/js/celebrate.js',
  'assets/icons/lucide-sprite.svg',
  'assets/icons/chore-icons.json',
  'assets/fonts/nunito-latin-wght.woff2',
  'assets/app-icon.svg',
  'assets/icon-180.png',
  'assets/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('api.php')) return;

  // Stale-while-revalidate: serve from cache, refresh in the background.
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const network = fetch(event.request)
        .then((res) => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
