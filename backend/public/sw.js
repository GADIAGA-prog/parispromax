const CACHE_NAME = 'parispromax-shell-20270101-4';
const CORE_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/styles.css?v=20270101-4',
  '/app.js?v=20270101-4ecd',
  '/assets/logo-emblem-128.png',
  '/relief.css?v=20270101-4ecd',
  '/title.woff',
  '/manrope.woff',
  '/assets/pwa-icon-192.png',
  '/assets/pwa-icon-512.png',
  '/assets/race-flat.jpg',
  '/assets/race-harness.jpg',
  '/assets/race-finish.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Only the public homepage has an offline fallback. Authentication, account,
  // payment, race and admin requests always stay network-only.
  if (event.request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname === '/styles.css' ||
    url.pathname === '/relief.css' ||
    url.pathname === '/app.js' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      }))
    );
  }
});
