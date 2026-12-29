const CACHE = 'rawaj-v38';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/i18n.js',
  './js/icons.js',
  './js/state.js',
  './js/utils.js',
  './js/plans.js',
  './js/views/dashboard.js',
  './js/views/invoices.js',
  './js/views/clients.js',
  './js/views/services.js',
  './js/views/reports.js',
  './js/views/assistant.js',
  './js/views/settings.js',
  './js/views/pos.js',
  './js/views/whatsapp.js',
  './assets/rawaj-logo.png',
  './assets/rawaj-mark.png',
  './assets/bankily-logo-lockup.jpg',
  './assets/sedad-logo.jpg',
  './assets/masrvi-logo.jpg',
  './assets/hero.jpg',
  './assets/reports-art.jpg',
  './assets/empty.jpg',
  './assets/ico-wallet.jpg',
  './assets/ico-clock.jpg',
  './assets/ico-invoice.jpg',
  './assets/ico-clients.jpg',
  './assets/ico-chart.jpg',
  './assets/ico-partial.jpg',
  './assets/ico-services.jpg',
  './assets/ico-pro.jpg',
  './assets/ico-pos.jpg',
  './assets/ico-paycard.jpg',
  './assets/ico-whatsapp.jpg',
  './icon.png',
  './icon-192.png',
  './manifest.webmanifest'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(ASSETS.map(u => fetch(u, { cache: 'reload' }).then(r => (r.ok ? c.put(u, r) : null)).catch(() => null))))
      .then(() => self.skipWaiting())
  );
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
  // Never intercept or cache Cloud Run API endpoints or health checks
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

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

  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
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
