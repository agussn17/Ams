const PAGE_CACHE = 'air-pages-v10';
const ASSET_CACHE = 'air-assets-v10';
const NAV_TIMEOUT_MS = 8000;
const CACHE_PREFIX = 'air-';
const MAX_FONT_CACHE_ENTRIES = 30;
const CRITICAL_PRECACHE_ASSETS = ['/init.js', '/offline.html'];
const OPTIONAL_PRECACHE_ASSETS = [
  '/manifest.webmanifest',
  '/air-icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/favicon.png'
];
const CORE_SHELL_ASSETS = /*__PRECACHE_CORE__*/[];
const OPTIONAL_FIELD_VIEW_ASSETS = /*__PRECACHE_FIELD__*/[];
const PRECACHE_ASSETS = Array.from(
  new Set([...CRITICAL_PRECACHE_ASSETS, ...OPTIONAL_PRECACHE_ASSETS, ...CORE_SHELL_ASSETS, ...OPTIONAL_FIELD_VIEW_ASSETS])
);

async function trimFontCache(cache, maxEntries) {
  const keys = await cache.keys();
  const fontKeys = keys.filter((req) => {
    try {
      const u = new URL(req.url);
      return u.origin === 'https://fonts.googleapis.com' || u.origin === 'https://fonts.gstatic.com';
    } catch {
      return false;
    }
  });
  if (fontKeys.length <= maxEntries) return;
  const toDelete = fontKeys.slice(0, fontKeys.length - maxEntries);
  await Promise.all(toDelete.map((key) => cache.delete(key)));
}

self.addEventListener('install', (event) => {
  const criticalAssets = Array.from(new Set([...CRITICAL_PRECACHE_ASSETS, ...CORE_SHELL_ASSETS]));
  event.waitUntil(
    Promise.all([
      caches.open(ASSET_CACHE).then((cache) =>
        Promise.all([
          cache.addAll(criticalAssets),
          ...OPTIONAL_PRECACHE_ASSETS.concat(OPTIONAL_FIELD_VIEW_ASSETS).map((asset) => cache.add(asset).catch(() => {}))
        ])
      ),
      caches.open(PAGE_CACHE).then((cache) => cache.add('/'))
    ])
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== PAGE_CACHE && key !== ASSET_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  if (
    url.hostname === 'script.google.com' ||
    url.hostname === 'script.googleusercontent.com'
  ) {
    return;
  }

  if (
    request.method === 'GET' &&
    (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com')
  ) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSET_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') {
        event.waitUntil(
          cache.put(request, response.clone()).then(() => trimFontCache(cache, MAX_FONT_CACHE_ENTRIES))
        );
      }
      return response;
    })());
    return;
  }

  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith((async () => {
      const cache = await caches.open(PAGE_CACHE);
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), NAV_TIMEOUT_MS) : null;
      try {
        const response = await fetch(request, controller ? { signal: controller.signal } : undefined);
        const contentType = response.headers.get('content-type') || '';
        if (response.ok && contentType.indexOf('text/html') !== -1) {
          event.waitUntil(
            Promise.all([
              cache.put(request, response.clone()),
              cache.put('/', response.clone())
            ])
          );
        }
        return response;
      } catch (error) {
        const cached = await cache.match(request) || await cache.match('/');
        if (cached) return cached;
        const assetCache = await caches.open(ASSET_CACHE);
        const offlineFallback = await assetCache.match('/offline.html');
        if (offlineFallback) return offlineFallback;
        throw error;
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }
    })());
    return;
  }

  const isHashedAsset =
    url.pathname.startsWith('/assets/') &&
    /-[A-Za-z0-9_-]{8,}\.[^/]+$/.test(url.pathname);
  const isPrecachedAsset = PRECACHE_ASSETS.includes(url.pathname);
  if (!isHashedAsset && !isPrecachedAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.ok) {
      event.waitUntil(cache.put(request, response.clone()));
    }
    return response;
  })());
});
