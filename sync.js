/* Ashish Pharmaceuticals – offline collection app
 * Shared by the page (app.js) and the service worker (sw.js): local storage on the phone (IndexedDB),
 * calls to the portal server, and sending the collections saved on the phone.
 */
(function (root) {
  'use strict';
  var DB_NAME = 'ap-offline', DB_VER = 1;
  var dbp = null;

  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      var rq = indexedDB.open(DB_NAME, DB_VER);
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'clientKey' });
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { dbp = null; reject(rq.error); };
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(store, mode), st = t.objectStore(store), out;
        var r = fn(st);
        if (r && 'onsuccess' in r) r.onsuccess = function () { out = r.result; };
        t.oncomplete = function () { resolve(out); };
        t.onerror = t.onabort = function () { reject(t.error); };
      });
    });
  }
  var kv = {
    get: function (k) { return tx('kv', 'readonly', function (s) { return s.get(k); }); },
    set: function (k, v) { return tx('kv', 'readwrite', function (s) { return s.put(v, k); }); },
    del: function (k) { return tx('kv', 'readwrite', function (s) { return s.delete(k); }); }
  };
  var queue = {
    all: function () { return tx('queue', 'readonly', function (s) { return s.getAll(); }).then(function (l) { return (l || []).sort(function (a, b) { return a.savedAt < b.savedAt ? -1 : 1; }); }); },
    put: function (item) { return tx('queue', 'readwrite', function (s) { return s.put(item); }); },
    del: function (key) { return tx('queue', 'readwrite', function (s) { return s.delete(key); }); }
  };

  /** one call to the portal (Apps Script doPost). Rejects with err.network = true when there is no connection. */
  function call(action, payload, token) {
    return kv.get('apiUrl').then(function (url) {
      url = url || root.AP_API_URL;
      if (!url) { var e0 = new Error('The portal link is not set.'); e0.code = 'SETUP'; throw e0; }
      return fetch(url, {
        method: 'POST', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },     // a "simple" request: no CORS pre-flight
        body: JSON.stringify({ action: action, token: token || null, payload: payload || {} })
      }).catch(function (e) { var n = new Error('No internet connection.'); n.network = true; throw n; })
        .then(function (r) {
          if (!r.ok) { var h = new Error('Server error (' + r.status + '). Try again.'); h.network = r.status >= 500 || r.status === 0; throw h; }
          return r.text();
        })
        .then(function (t) {
          var j;
          try { j = JSON.parse(t); } catch (x) { var p = new Error('Unexpected answer from the portal – check the portal link.'); p.network = /<html/i.test(t) && /accounts\.google|signin/i.test(t); throw p; }
          if (!j.ok) { var a = new Error(j.error || 'Error'); a.code = j.code; throw a; }
          return j.data;
        });
    });
  }

  var syncing = null;
  /** send every collection still on the phone. Resolves with {sent, problems, waiting, needLogin}. */
  function syncQueue() {
    if (syncing) return syncing;
    // the page and the background worker may both try: only one sends at a time (lock kept in the phone's storage)
    var me = Math.random().toString(36).slice(2);
    syncing = kv.get('syncLock').then(function (l) {
      if (l && l.by !== me && Date.now() - l.at < 30000) { var b = new Error('busy'); b.busy = true; throw b; }
      return kv.set('syncLock', { by: me, at: Date.now() });
    }).then(function () { return Promise.all([kv.get('session'), queue.all()]); }).then(function (r) {
      var sess = r[0], items = r[1].filter(function (i) { return i.status === 'waiting' || i.status === 'sending'; });
      var res = { sent: 0, problems: 0, waiting: items.length, needLogin: false };
      if (!items.length) return res;
      if (!sess || !sess.token) { res.needLogin = true; return res; }
      var chain = Promise.resolve();
      var stop = false;
      items.forEach(function (it) {
        chain = chain.then(function () {
          if (stop) return;
          if (it.username !== sess.username) { res.needLogin = true; return; }   // saved by another login on this phone
          it.status = 'sending'; it.lastTry = new Date().toISOString();
          return queue.put(it).then(function () {
            var p = JSON.parse(JSON.stringify(it.payload));
            p.clientKey = it.clientKey;
            if (it.savedOffline) { p.offlineDate = it.collectedOn; p.offlineAt = it.savedAtText; }
            return call('submitCollection', p, sess.token);
          }).then(function (d) {
            it.status = 'sent'; it.entryId = d.entryId; it.sentAt = new Date().toISOString(); it.error = '';
            if (it.payload.proof) it.payload.proof = { name: it.payload.proof.name, sent: true };   // free the photo space
            res.sent++; res.waiting--;
            return queue.put(it);
          }, function (e) {
            if (e.network) { it.status = 'waiting'; it.savedOffline = true; stop = true; return queue.put(it); }
            if (e.code === 'AUTH') { it.status = 'waiting'; res.needLogin = true; stop = true; return queue.put(it); }
            it.status = 'problem'; it.error = e.message; res.problems++; res.waiting--;
            return queue.put(it);
          });
        });
      });
      return chain.then(function () {
        // keep sent items 3 days for reference (tidied by the page only)
        if (typeof window === 'undefined') return res;
        var cut = Date.now() - 3 * 86400000;
        return queue.all().then(function (all) {
          return Promise.all(all.filter(function (i) { return i.status === 'sent' && new Date(i.sentAt).getTime() < cut; }).map(function (i) { return queue.del(i.clientKey); }));
        }).then(function () { return res; });
      });
    }).then(function (r) { syncing = null; return kv.del('syncLock').then(function () { return r; }); }, function (e) {
      syncing = null;
      if (e.busy) return { sent: 0, problems: 0, waiting: 0, busy: true };
      return kv.del('syncLock').then(function () { throw e; });
    });
    return syncing;
  }

  root.APSync = { db: db, kv: kv, queue: queue, call: call, syncQueue: syncQueue };
})(typeof self !== 'undefined' ? self : this);
