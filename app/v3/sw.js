'use strict';
var CACHE_NAMESPACE = 'haress-v3-cache-';
var CACHE_NAME = CACHE_NAMESPACE + 'library-v18-20261213-dusk2';
var SHELL = [
  '/v3/',
  '/v3/index.html',
  '/v3/app-mode.js',
  '/v3/site.css?v=20261213-dusk2',
  '/v3/adhan.css?v=20261212-adhanpush3',
  '/v3/nudge-media.js?v=20261203-v4b',
  '/v3/hero-featured-400.webp',
  '/v3/council.jpg?v=20261128',
  '/v3/v3.js?v=20261212-ms2',
  '/v3/drawer.js?v=20261204-drawer2',
  '/v3/routes.js?v=20261204-routes1',
  '/v3/yawmi-portrait.webp',
  '/v3/lecture-recordings.js?v=20261207-rec1',
  '/v3/user-data-sync.js?v=20261208-sync1',
  '/v3/v3-runtime.js?v=20261213-greats1',
  '/v3/video-card.js?v=20261213-vcard2',
  '/v3/adhan-audio.js?v=20261212-adhanpush2',
  '/v3/adhan-push.js?v=20261212-adhanpush3',
  '/v3/prayer-places.js?v=20261212-places1',
  '/v3/visitor-location.js?v=20261212-autoloc1',
  '/v3/adhan-audio.js?v=20261212-adhanpush2',
  '/v3/adhan-push.js?v=20261212-adhanpush2',
  '/v3/v3-books.js?v=20261208-search1',
  '/v3/library-search.js?v=20261208-search1',
  '/v3/library-media.js?v=20261208-search1',
  '/v3/v3-adapter.js?v=20261128',
  '/v3/manifest.json?v=20261205-pwa1',
  '/v3/offline.html',
  '/icons/icon-192.png'
];
// Files the page loads from outside /v3/. adhan is required for prayer times offline.
var EXTERNAL = ['/vendor/adhan.umd.min.js?v=20261128', '/supabase-config.js', '/runtime-config.js', '/turnstile-config.js', '/onesignal-config.js'];
// Loaded on demand (sign-in); cached when fetched but not downloaded in advance.
var EXTERNAL_LAZY = ['/auth-client.js'];
function isExternal(pathname) { return EXTERNAL.concat(EXTERNAL_LAZY).some(function (url) { return url.split('?')[0] === pathname; }); }
self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    var cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL);
    await Promise.all(EXTERNAL.map(function (u) { return cache.add(u).catch(function () {}); }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function (key) {
      return key.indexOf(CACHE_NAMESPACE) === 0 && key !== CACHE_NAME;
    }).map(function (key) { return caches.delete(key); }));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET' || request.headers.has('authorization') ||
      request.headers.has('range') || request.cache === 'no-store') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.indexOf('/api/') !== -1 ||
      (url.pathname.indexOf('/v3/') !== 0 && !isExternal(url.pathname))) return;
  if (request.mode === 'navigate') {
    event.respondWith((async function () {
      try {
        var fresh = await fetch(request);
        if (fresh.ok) {
          var cache = await caches.open(CACHE_NAME);
          await cache.put('/v3/index.html', fresh.clone());
        }
        return fresh;
      } catch (error) {
        var cache = await caches.open(CACHE_NAME);
        return (await cache.match(request)) || (await cache.match('/v3/index.html')) ||
          (await cache.match('/v3/offline.html')) ||
          new Response('لا يوجد اتصال بالإنترنت.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }
  // Styles, scripts, fonts and images: fresh copy when online, cached copy when offline.
  if (/\.(?:css|js|json|jpe?g|png|webp|avif|svg|ico|woff2?)$/i.test(url.pathname)) {
    event.respondWith((async function () {
      var cache = await caches.open(CACHE_NAME);
      try {
        var fresh = await fetch(request);
        if (fresh.ok) await cache.put(request, fresh.clone()).catch(function () {});
        return fresh;
      } catch (error) {
        var cached = await cache.match(request);
        if (cached) return cached;
        throw error;
      }
    })());
  }
});
