const CACHE_NAME = 'ttr-shell-v2';
const APP_SHELL = [
  './',
  './index.html',
  './pulse.html',
  './manifest.webmanifest',
  './icons/ttr-icon.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith('ttr-shell-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Always try the live site first for page navigation; fall back to the app shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy));
        }
        return response;
      }).catch(async () => (await caches.match('./index.html')) || Response.error())
    );
    return;
  }

  // Cache only the static app shell. Never cache API data, auth, or user videos.
  const allowed = ['/','/index.html','/pulse.html','/manifest.webmanifest','/icons/ttr-icon.svg'];
  if (!allowed.includes(url.pathname)) return;

  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request))
  );
});