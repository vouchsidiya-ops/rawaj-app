const CACHE = 'rawaj-v52';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './vendor/supabase.js',
  './js/app.js',
  './js/offline.js',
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
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function fetchWithFastFallback(request, timeoutMs = 3500) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      caches.match(request, { ignoreSearch: true }).then(hit => {
        if (hit && !done) {
          done = true;
          resolve(hit);
        }
      }).catch(() => {});
    }, timeoutMs);

    fetch(request, { cache: 'no-cache' })
      .then(res => {
        clearTimeout(timer);
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(request, clone)).catch(() => {});
        }
        if (!done) {
          done = true;
          if (res && res.ok) resolve(res);
          else caches.match(request, { ignoreSearch: true }).then(hit => resolve(hit || res));
        }
      })
      .catch(err => {
        clearTimeout(timer);
        if (!done) {
          done = true;
          caches.match(request, { ignoreSearch: true }).then(hit => {
            if (hit) resolve(hit);
            else reject(err);
          });
        }
      });
  });
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  // Cache-first for static images & local vendor bundle (instant offline startup)
  if (/\.(png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname) || url.pathname.startsWith('/vendor/')) {
    e.respondWith(
      caches.match(e.request).then(hit => {
        if (hit) return hit;
        return fetch(e.request).then(res => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then(c => c.put(e.request, clone)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // App navigation fallback: always return cached index.html when offline
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetchWithFastFallback(e.request, 3500).catch(() =>
        caches.match('./index.html').then(hit => hit || caches.match('./'))
      )
    );
    return;
  }

  // JS / CSS / Manifest: network with fast 3.5s cache fallback for flaky 3G / offline
  e.respondWith(fetchWithFastFallback(e.request, 3500));
});
