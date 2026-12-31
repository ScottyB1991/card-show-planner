const CACHE_NAME = 'the-card-map-v31.3';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=30.6',
  './ni-places.js?v=1',
  './location-lookup.js?v=2',
  './app.js?v=31.3',
  './trip-tools.js?v=30.1',
  './tester-polish.js?v=27',
  './card-identity.js?v=27.1',
  './ui-polish.js?v=30.6',
  './pwa.js?v=31.3',
  './manifest.webmanifest',
  './offline.html',
  './the-card-map-banner.png',
  './the-card-map-banner-mobile.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

// Only cache app assets. Never clear account or preference storage.
const shellUrls = new Set(APP_SHELL.map(path => new URL(path, self.location.href).href));
const criticalAssets = APP_SHELL.filter(path => path === './index.html' ||
  path === './offline.html' || /\.(?:js|css)\?/.test(path));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // An incomplete executable shell must not replace the working version.
    await cache.addAll(criticalAssets.map(path => new Request(new URL(path, self.location.href), { cache: 'reload' })));
    await Promise.allSettled(APP_SHELL.filter(path => !criticalAssets.includes(path))
      .map(path => cache.add(new Request(new URL(path, self.location.href), { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('the-card-map-') && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, navigation = false) {
  const cache = await caches.open(CACHE_NAME);
  try {
    // Revalidate the document against the server, not the phone's HTTP cache.
    const response = await fetch(request, { cache: navigation ? 'no-store' : 'no-cache' });
    if (response.ok) {
      if (!navigation || (response.headers.get('content-type') || '').includes('text/html')) {
        try { await cache.put(request, response.clone()); } catch (_) {}
      }
      return response;
    }
    // A temporary server failure should still allow offline use.
    if (response.status < 500) return response;
    throw new Error('Temporary server failure');
  } catch (_) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (navigation) return (await cache.match('./index.html')) || (await cache.match('./offline.html')) || Response.error();
    return Response.error();
  }
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(networkFirst(event.request, true));
  } else if (shellUrls.has(url.href)) {
    // File URLs are versioned. Use the matching shell; fetch if it is missing.
    event.respondWith(caches.open(CACHE_NAME).then(async cache =>
      (await cache.match(event.request)) || networkFirst(event.request)));
  } else if (url.pathname === new URL('./events.json', self.location.href).pathname) {
    // Allow refreshed event data when online; do not cache unrelated requests.
    event.respondWith(networkFirst(event.request));
  }
});
