const CACHE_NAME = 'hussamsoft-shabwa-v16-24';
const APP_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/mod_emblem.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/logo.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(APP_ASSETS.map((assetUrl) =>
        fetch(assetUrl, { cache: 'no-store' })
          .then((r) => (r && r.ok ? cache.put(assetUrl, r) : null))
          .catch(() => {})
      ))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function fetchWithTimeout(request, timeoutMs, noStore) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network_timeout')), timeoutMs);
    const reqInit = noStore ? { cache: 'no-store' } : undefined;
    fetch(request, reqInit).then(
      (resp) => { clearTimeout(timer); resolve(resp); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

self.addEventListener('fetch', (event) => {
  const url = event.request.url || '';
  if (
    event.request.method !== 'GET' ||
    url.includes('/api/') ||
    url.includes('sync.php') ||
    url.includes('telegram.org') ||
    url.includes('googleapis.com')
  ) {
    return;
  }

  const isNav = event.request.mode === 'navigate' || url.endsWith('/') || url.includes('index.html');
  const isMeta = url.includes('manifest.json');
  const netPromise = (isNav || isMeta)
    ? fetchWithTimeout(event.request, 5000, true)
    : fetchWithTimeout(event.request, 6000, false);

  event.respondWith(
    netPromise
      .then((resp) => {
        if (resp && resp.status === 200 && resp.type === 'basic') {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, clone).catch(() => {});
            if (isNav) {
              cache.put('./index.html', resp.clone()).catch(() => {});
            }
          }).catch(() => {});
        }
        return resp;
      })
      .catch(() =>
        caches.match(event.request).then((cached) =>
          cached || (isNav ? (caches.match('./index.html').then((c) => c || caches.match('./'))) : undefined)
        )
      )
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifId = (event.notification && event.notification.data && event.notification.data.notifId) || '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (notifId) client.postMessage({ type: 'OPEN_NOTIFICATION', notifId });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html' + (notifId ? ('#notif=' + encodeURIComponent(notifId)) : ''));
      }
    })
  );
});
