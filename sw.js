const CACHE = 'rawaj-v17';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/state.js',
  './js/utils.js',
  './js/views/dashboard.js',
  './js/views/invoices.js',
  './js/views/clients.js',
  './js/views/services.js',
  './js/views/reports.js',
  './js/views/studio.js',
  './js/views/settings.js',
  './assets/hero.jpg',
  './assets/brand-art.jpg',
  './assets/reports-art.jpg',
  './assets/empty.jpg',
  './assets/ico-wallet.jpg',
  './assets/ico-clock.jpg',
  './assets/ico-invoice.jpg',
  './assets/ico-clients.jpg',
  './assets/ico-chart.jpg',
  './assets/ico-partial.jpg',
  './assets/ico-services.jpg',
  './icon.png',
  './icon-192.png',
  './manifest.webmanifest'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;

  // Cache-first for static images & icons for instant 0ms tab switches
  if (/\.(png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname)) {
    e.respondWith(
      caches.match(e.request).then(hit => {
        if (hit) return hit;
        return fetch(e.request).then(res => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then(c => c.put(e.request, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first for HTML/CSS/JS with safe ok-check before caching
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
          return res;
        }
        return caches.match(e.request).then(hit => hit || res);
      })
      .catch(() => caches.match(e.request))
  );
});
