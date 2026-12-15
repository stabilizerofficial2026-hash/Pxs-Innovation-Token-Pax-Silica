/* PXS service worker. Caches the app shell only. Never caches /api/ or partial (range) responses. */
const VERSION = 'pxs-shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/assets/pxs-logo.webp',
  '/assets/hero-poster.jpg', '/assets/icons/app-192.png', '/assets/icons/app-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || req.headers.has('range')) return;   // always live
  if (req.mode === 'navigate') {
    // Network first for pages, so updates arrive; fall back to the cached shell offline
    e.respondWith(fetch(req).then(r => {
      if (r.ok) caches.open(VERSION).then(c => c.put('/index.html', r.clone()));
      return r;
    }).catch(() => caches.match('/index.html')));
    return;
  }
  // Cache first for static assets
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok && r.type === 'basic') caches.open(VERSION).then(c => c.put(req, r.clone()));
    return r;
  })));
});
