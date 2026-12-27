const CACHE_NAME = 'abs-timer-v2';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './workouts.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        APP_SHELL.map(async (url) => {
          const request = new Request(url, { cache: 'reload' });
          const response = await fetch(request);
          if (!response.ok) {
            throw new Error(`Failed to precache ${url}: ${response.status}`);
          }
          await cache.put(url, response);
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('abs-timer-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for workouts.json so additions/edits appear on reload
  if (url.pathname.endsWith('/workouts.json')) {
    event.respondWith(handleWorkoutsRequest(request));
    return;
  }

  // Network-first for HTML navigations, falling back to cached index.html offline
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  // Cache-first for static app shell assets
  event.respondWith(handleStaticRequest(request));
});

async function handleWorkoutsRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.ok) {
      // Only overwrite the cached copy if the response is parseable JSON.
      // Still return the raw response so the app can display validation errors.
      try {
        await response.clone().json();
        await cache.put('./workouts.json', response.clone());
      } catch {
        // Keep previous cached copy intact
      }
    }
    return response;
  } catch {
    const cached = (await cache.match('./workouts.json')) || (await cache.match(request));
    if (cached) return cached;
    return new Response(
      JSON.stringify({ error: 'Offline and no cached workouts.json found.' }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}

async function handleNavigationRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put('./index.html', response.clone());
    }
    return response;
  } catch {
    return (
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
    );
  }
}

async function handleStaticRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}
