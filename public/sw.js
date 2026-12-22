const CACHE_VERSION = 'btc-macro-terminal-v2';
const SHELL_PRECACHE = [
  '/',
  '/manifest.webmanifest',
  '/theme-init.js',
  '/icons/app-icon.svg',
  '/icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL_PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests (SPA HTML shell): network-first with offline fallback to '/'
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(
              caches.open(CACHE_VERSION).then((cache) => cache.put('/', copy))
            );
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match('/'))
        )
    );
    return;
  }

  // Unhashed root files (e.g. /theme-init.js, /manifest.webmanifest): network-first so updates apply immediately
  const isUnhashedRootAsset =
    url.pathname === '/theme-init.js' || url.pathname === '/manifest.webmanifest';

  if (isUnhashedRootAsset) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(
              caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy))
            );
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // A missing chunk can resolve to an HTML shell during a release. Never reuse that
  // response as executable content. Versioned script/style URLs are immutable.
  if (/^\/assets\/.+\.(?:js|css)$/.test(url.pathname)) {
    const mime = url.pathname.endsWith('.css')
      ? /^text\/css(?:;|$)/i
      : /^(?:text|application)\/(?:java|ecma)script(?:;|$)/i;
    const valid = (response) => response?.status === 200 && mime.test(response.headers.get('content-type') || '');
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION).catch(() => null);
      const saved = await cache?.match(request).catch(() => null);
      if (valid(saved)) return saved;
      let response = await fetch(request);
      if (response.ok && !valid(response)) response = await fetch(request, { cache: 'reload' });
      if (valid(response) && cache) {
        await cache.put(request, response.clone()).catch(() => undefined);
      }
      return response;
    })());
    return;
  }

  // Other static assets & local icons: stale-while-revalidate
  const isStaticResource =
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg');

  if (!isStaticResource) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            event.waitUntil(
              caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy))
            );
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
