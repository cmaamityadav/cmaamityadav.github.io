/* Service worker: keeps the app on the phone so it opens without internet, and sends saved collections
 * in the background when the connection returns (Background Sync, Chrome on Android). */
var VERSION = 'ap-offline-v1';
var SHELL = ['./', 'index.html', 'app.js', 'sync.js', 'config.js', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
importScripts('config.js', 'sync.js');

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// app files: from the phone first (instant, works offline), refreshed in the background when online
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;   // portal calls go straight to the network
  e.respondWith(caches.open(VERSION).then(function (c) {
    return c.match(req, { ignoreSearch: true }).then(function (hit) {
      var net = fetch(req).then(function (r) { if (r && r.ok) c.put(req, r.clone()); return r; }).catch(function () { return null; });
      if (hit) { e.waitUntil(net); return hit; }
      return net.then(function (r) { return r || c.match('index.html'); });
    });
  }));
});
function tellPages(msg) {
  return self.clients.matchAll({ includeUncontrolled: true }).then(function (cs) { cs.forEach(function (c) { c.postMessage(msg); }); });
}
self.addEventListener('sync', function (e) {
  if (e.tag !== 'ap-queue') return;
  e.waitUntil(APSync.syncQueue().then(function (r) { return tellPages({ type: 'synced', result: r }); }));
});
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'sync') e.waitUntil(APSync.syncQueue().then(function (r) { return tellPages({ type: 'synced', result: r }); }));
});
