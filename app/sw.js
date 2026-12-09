// Offline support: always try the network first, fall back to the cached copy
// (so the app still opens at a job site with no signal).
var CACHE = 'coatwright-v43';
var FILES = ['./', 'index.html', 'styles.css', 'units.js', 'pricing.js', 'takeoff.js', 'plan.js', 'finishes.js', 'commands.js', 'stats.js', 'billing.js', 'currency.js', 'config.js', 'sync.js', 'account.js', 'app.js', 'icon.svg', 'manifest.json', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  // Only Coatwright's own files are cached; account and payment servers are never stored offline.
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () { return caches.match(e.request); })
  );
});
