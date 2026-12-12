/* Ashish Pharmaceuticals – offline collection app for salesmen.
 * Works without internet: the customer list is kept on the phone, collections are saved on the phone and sent
 * to the portal automatically when the connection returns. The portal still checks every collection. */
(function () {
  'use strict';
  var K = APSync.kv, Q = APSync.queue;
  var S = { sess: null, pack: null, tab: 'beat', q: '', items: [], installEvt: null, refreshing: false };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // ---------- helpers ----------
  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { n = Math.round((+n || 0) * 100) / 100; var f = n % 1 ? 2 : 0; return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: f, maximumFractionDigits: f }); }
  function r2(n) { return Math.round((+n || 0) * 100) / 100; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fdate(s) { var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '-' + m[2] + '-' + m[1] : String(s || ''); }
  function ftime(d) { var h = d.getHours(); return (h % 12 || 12) + ':' + pad(d.getMinutes()) + (h < 12 ? ' AM' : ' PM'); }
  function stamp(d) { d = d || new Date(); return fdate(ymd(d)) + ' ' + ftime(d); }
  function ago(iso) {
    if (!iso) return '';
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ago' : stamp(new Date(iso));
  }
  function online() { return navigator.onLine !== false; }
  function isCash(mode) { return ((S.pack && S.pack.boot.cashModes) || ['Cash']).some(function (c) { return c.toUpperCase() === String(mode).toUpperCase(); }); }
  function toast(msg, kind) {
    var t = $('#toast'); t.textContent = msg; t.className = 'toast ' + (kind || ''); t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, kind === 'err' ? 6000 : 3500);
  }
  function show(view) { ['setup', 'login', 'main'].forEach(function (v) { $('#v-' + v).hidden = v !== view; }); $('#menu-btn').hidden = view !== 'main'; }
  function newKey() { return 'off-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }

  // ---------- network status ----------
  function paintNet() {
    var n = $('#net'); n.className = 'net ' + (online() ? 'on' : 'off'); n.textContent = online() ? 'Online' : 'Offline';
  }
  window.addEventListener('online', function () { paintNet(); afterOnline(); });
  window.addEventListener('offline', function () { paintNet(); renderMain(); });

  // ---------- start ----------
  function start() {
    paintNet();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
      navigator.serviceWorker.addEventListener('message', function (e) {
        if (e.data && e.data.type === 'synced') afterSync(e.data.result);
      });
    }
    Promise.all([K.get('apiUrl'), K.get('session'), K.get('pack'), Q.all()]).then(function (r) {
      var url = r[0] || self.AP_API_URL;
      S.sess = r[1] || null; S.pack = r[2] || null; S.items = r[3] || [];
      if (!url) { show('setup'); return; }
      if (!S.sess) { showLogin(); return; }
      $('#who').textContent = S.sess.name || S.sess.username;
      show('main'); renderMain();
      if (online()) afterOnline();
    });
  }

  // ---------- setup ----------
  $('#setup-btn').onclick = function () {
    var u = $('#setup-url').value.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\/.+\/exec(\?.*)?$/.test(u)) { $('#setup-err').textContent = 'Paste the full portal link ending in /exec.'; return; }
    K.set('apiUrl', u.replace(/\?.*$/, '')).then(function () { $('#setup-err').textContent = ''; S.sess ? (show('main'), renderMain()) : showLogin(); });
  };

  // ---------- login ----------
  function showLogin(note) {
    show('login');
    var other = S.items.filter(function (i) { return i.status !== 'sent'; });
    $('#login-note').textContent = note || (other.length ? other.length + ' collection(s) saved on this phone by ' + other[0].username + ' are waiting. Log in as ' + other[0].username + ' to send them.' : 'Log in once with internet. After that the app works without internet.');
    if (S.sess) $('#login-user').value = S.sess.username;
  }
  $('#login-form').onsubmit = function (ev) {
    ev.preventDefault();
    var u = $('#login-user').value.trim().toLowerCase(), p = $('#login-pass').value;
    if (!online()) { $('#login-err').textContent = 'Logging in needs internet. Connect once, then the app works offline.'; return; }
    $('#login-btn').disabled = true; $('#login-err').textContent = '';
    APSync.call('login', { username: u, password: p }).then(function (d) {
      if (!d.user || d.user.role !== 'SALESPERSON') throw new Error('This app is for salesmen. Please use the portal.');
      if (d.user.mustChangePassword) throw new Error('Please change your password in the portal first, then log in here.');
      var hours = d.sessionHours || 12;
      S.sess = { token: d.token, username: d.user.username, name: d.user.name, exp: Date.now() + hours * 3600000 };
      S.needLogin = false;
      return K.set('session', S.sess);
    }).then(function () {
      $('#login-pass').value = '';
      $('#who').textContent = S.sess.name;
      show('main'); renderMain();
      return refreshPack(true).then(function () { return syncNow(); });
    }).catch(function (e) {
      $('#login-err').textContent = e.network ? 'No internet connection.' : e.message;
    }).then(function () { $('#login-btn').disabled = false; });
  };

  // ---------- data from the portal ----------
  function refreshPack(force) {
    if (!S.sess || !online() || S.refreshing) return Promise.resolve();
    var age = S.pack ? Date.now() - new Date(S.pack.fetchedAt).getTime() : Infinity;
    if (!force && age < 15 * 60000 && S.pack.beat.date === ymd()) return Promise.resolve();
    S.refreshing = true; renderBanner();
    return APSync.call('offlinePack', {}, S.sess.token).then(function (p) {
      p.fetchedAt = new Date().toISOString(); p.username = S.sess.username;
      S.pack = p;
      return K.set('pack', p);
    }).catch(function (e) {
      if (e.code === 'AUTH') { S.needLogin = true; }
      else if (!e.network) toast(e.message, 'err');
    }).then(function () { S.refreshing = false; renderMain(); });
  }
  function syncNow() {
    if (!online()) { bgSync(); return Promise.resolve(); }
    return APSync.syncQueue().then(afterSync, function (e) { toast(e.message, 'err'); });
  }
  function bgSync() {   // ask Chrome to send the saved collections when the connection is back, even if the app is closed
    if ('serviceWorker' in navigator && 'SyncManager' in window) navigator.serviceWorker.ready.then(function (r) { return r.sync.register('ap-queue'); }).catch(function () {});
  }
  function afterSync(r) {
    return Q.all().then(function (items) {
      S.items = items;
      if (r && r.needLogin) S.needLogin = true;
      if (r && r.sent) { toast(r.sent + ' collection(s) sent to the office ✓', 'ok'); return refreshPack(true); }
      if (r && r.problems) toast(r.problems + ' collection(s) need attention – see Saved.', 'err');
    }).then(renderMain);
  }
  function afterOnline() {
    if (!S.sess) return;
    syncNow().then(function () { return refreshPack(false); });
  }
  setInterval(function () { if (online() && S.sess && !document.hidden) afterOnline(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && online() && S.sess) afterOnline(); });

  // ---------- local amounts not yet in the downloaded list ----------
  function localByBill() {
    var packAt = S.pack ? new Date(S.pack.fetchedAt).getTime() : 0, out = {}, byParty = {};
    S.items.forEach(function (i) {
      if (i.status === 'sent' && new Date(i.sentAt).getTime() <= packAt) return;   // already inside the list
      if (S.sess && i.username !== S.sess.username) return;
      byParty[i.party] = r2((byParty[i.party] || 0) + i.payload.amount);
      (i.payload.allocations || []).forEach(function (a) { out[a.billNo] = r2((out[a.billNo] || 0) + a.amount); });
    });
    return { bill: out, party: byParty };
  }
  function partyList(tab) {
    if (!S.pack) return [];
    var src = tab === 'all' ? S.pack.all : S.pack.beat, loc = localByBill();
    return (src.parties || []).map(function (p) {
      var rem = 0;
      p.bills.forEach(function (b) { rem += Math.max(0, r2((b.remaining !== undefined ? b.remaining : b.balanceNow) - (loc.bill[b.billNo] || 0))); });
      return { p: p, remaining: r2(rem), onPhone: loc.party[p.party] || 0 };
    });
  }

  // ---------- main screen ----------
  function renderBanner() {
    var h = '';
    var waiting = S.items.filter(function (i) { return i.status === 'waiting' || i.status === 'sending'; }).length;
    var problems = S.items.filter(function (i) { return i.status === 'problem'; }).length;
    if (S.installEvt) h += '<div class="note info">Install the app on this phone for quick access, also without internet. <button class="btn small" id="b-install">Install</button></div>';
    if (!online()) h += '<div class="note warn">You are offline. Collections are saved on the phone and sent automatically when internet returns.</div>';
    if (S.needLogin && online()) h += '<div class="note err">Your login has expired. Log in again to send saved collections. <button class="btn small" id="b-login">Log in</button></div>';
    if (waiting) h += '<div class="note warn">' + waiting + ' collection(s) waiting to be sent' + (online() ? ' <button class="btn small" id="b-send">Send now</button>' : '') + '</div>';
    if (problems) h += '<div class="note err">' + problems + ' collection(s) not accepted by the portal – open <b>Saved</b>.</div>';
    if (S.pack) {
      var stale = S.pack.beat.date !== ymd();
      h += '<div class="note ' + (stale ? 'warn' : 'info') + ' small">' + (stale ? 'Customer list is from ' + fdate(S.pack.beat.date) + '. Connect to internet to update. ' : 'Customer list updated ' + ago(S.pack.fetchedAt) + '. ') +
        (S.refreshing ? 'Updating…' : (online() ? '<button class="btn small" id="b-refresh">Update</button>' : '')) + '</div>';
    } else h += '<div class="note warn">' + (online() ? (S.refreshing ? 'Downloading your customer list…' : 'Customer list not downloaded yet. <button class="btn small" id="b-refresh">Download</button>') : 'Connect to internet once to download your customer list.') + '</div>';
    $('#banner').innerHTML = h;
    if ($('#b-install')) $('#b-install').onclick = install;
    if ($('#b-login')) $('#b-login').onclick = function () { showLogin('Log in again to send the saved collections.'); };
    if ($('#b-send')) $('#b-send').onclick = function () { syncNow(); };
    if ($('#b-refresh')) $('#b-refresh').onclick = function () { refreshPack(true); };
  }
  function renderMain() {
    if ($('#v-main').hidden) return;
    paintNet(); renderBanner();
    var unsent = S.items.filter(function (i) { return i.status !== 'sent'; }).length;
    $('#q-badge').hidden = !unsent; $('#q-badge').textContent = unsent;
    $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === S.tab); });
    $('#search-wrap').hidden = S.tab === 'saved';
    if (S.tab === 'saved') { $('#sum').innerHTML = ''; renderSaved(); return; }
    var list = partyList(S.tab), q = S.q.toUpperCase();
    var today = ymd(), todayLocal = S.items.filter(function (i) { return i.collectedOn === today && i.username === (S.sess && S.sess.username); }).reduce(function (a, i) { return a + i.payload.amount; }, 0);
    var tot = list.reduce(function (a, x) { return a + x.remaining; }, 0);
    $('#sum').innerHTML = '<div><small>Customers</small><b>' + list.length + '</b></div><div><small>Outstanding</small><b>' + money(tot) + '</b></div><div><small>Saved today</small><b>' + money(todayLocal) + '</b></div>';
    if (q) list = list.filter(function (x) { return (x.p.party + ' ' + (x.p.area || '') + ' ' + x.p.bills.map(function (b) { return b.billNo; }).join(' ')).toUpperCase().indexOf(q) >= 0; });
    $('#list').innerHTML = list.length ? list.slice(0, 300).map(function (x, i) {
      var p = x.p, pills = '';
      if (x.onPhone) pills += '<span class="pill warn">' + money(x.onPhone) + ' saved on phone</span> ';
      if (p.collected > 0) pills += '<span class="pill ok">' + money(p.collected) + ' collected</span> ';
      if (x.remaining <= 0.005) pills += '<span class="pill ok">cleared</span>';
      return '<div class="party" data-i="' + esc(p.party) + '"><div><div class="nm">' + esc(p.party) + '</div><div class="small muted">' + esc(p.area || '') + ' · ' + p.bills.length + ' bill(s)</div>' + pills + '</div><div class="amt"><b>' + money(x.remaining) + '</b><span class="small muted">due</span></div></div>';
    }).join('') : '<div class="empty">' + (S.pack ? (q ? 'No customer matches “' + esc(S.q) + '”.' : (S.tab === 'beat' ? 'No customers on today\'s beat. See “All customers”.' : 'No customers.')) : '') + '</div>';
    $$('#list .party').forEach(function (el) { el.onclick = function () { openForm(el.getAttribute('data-i')); }; });
  }
  $$('#tabs button').forEach(function (b) { b.onclick = function () { S.tab = b.getAttribute('data-tab'); renderMain(); }; });
  $('#q').oninput = function () { S.q = this.value; renderMain(); };

  // ---------- saved on the phone ----------
  function renderSaved() {
    var mine = S.items.slice().reverse();
    var lbl = { waiting: ['warn', 'Waiting for internet'], sending: ['info', 'Sending…'], sent: ['ok', 'Sent ✓'], problem: ['err', 'Not accepted'] };
    $('#list').innerHTML = mine.length ? mine.map(function (i) {
      var l = lbl[i.status] || ['info', i.status];
      return '<div class="q-item"><div class="row"><div><b>' + esc(i.party) + '</b><div class="small muted">' + esc(i.payload.mode) + ' · ' + esc(i.payload.reference) + ' · saved ' + esc(i.savedAtText) + (i.username !== (S.sess && S.sess.username) ? ' · by ' + esc(i.username) : '') + '</div></div><b>' + money(i.payload.amount) + '</b></div>' +
        '<div><span class="pill ' + l[0] + '">' + l[1] + (i.entryId ? ' ' + esc(i.entryId) : '') + '</span></div>' +
        (i.error ? '<div class="err small">' + esc(i.error) + '</div>' : '') +
        (i.status === 'problem' ? '<div class="acts"><button class="btn small" data-edit="' + esc(i.clientKey) + '">Correct</button><button class="btn small danger" data-del="' + esc(i.clientKey) + '">Delete</button></div>' :
          i.status === 'waiting' ? '<div class="acts"><button class="btn small danger" data-del="' + esc(i.clientKey) + '">Delete</button></div>' : '') + '</div>';
    }).join('') : '<div class="empty">Nothing saved on this phone.</div>';
    $$('[data-del]').forEach(function (b) {
      b.onclick = function () {
        var it = S.items.filter(function (i) { return i.clientKey === b.getAttribute('data-del'); })[0];
        if (!it || !confirm('Delete the ' + money(it.payload.amount) + ' collection from ' + it.party + '? It will not reach the office.')) return;
        Q.del(it.clientKey).then(function () { return Q.all(); }).then(function (l) { S.items = l; renderMain(); });
      };
    });
    $$('[data-edit]').forEach(function (b) {
      b.onclick = function () { var it = S.items.filter(function (i) { return i.clientKey === b.getAttribute('data-edit'); })[0]; if (it) openForm(it.party, it); };
    });
  }

  // ---------- collect form ----------
  var F = null;
  function findParty(name) {
    var srcs = S.pack ? [S.pack.all, S.pack.beat] : [];
    for (var k = 0; k < srcs.length; k++) { var p = (srcs[k].parties || []).filter(function (x) { return x.party === name; })[0]; if (p) return p; }
    return null;
  }
  function openForm(party, editItem) {
    var p = findParty(party);
    if (!p) { toast('Customer not found in the list on this phone. Update the list.', 'err'); return; }
    var loc = localByBill();
    if (editItem) (editItem.payload.allocations || []).forEach(function (a) { loc.bill[a.billNo] = r2((loc.bill[a.billNo] || 0) - a.amount); });
    F = { party: p.party, edit: editItem || null, sel: {}, manual: false, proof: null,
      bills: p.bills.map(function (b) { return { billNo: b.billNo, billDate: b.billDate, available: Math.max(0, r2((b.remaining !== undefined ? b.remaining : b.balanceNow) - (loc.bill[b.billNo] || 0))) }; })
        .filter(function (b) { return b.available > 0.005; }).sort(function (a, b) { return a.billDate < b.billDate ? -1 : 1; }) };
    $('#f-party').textContent = p.party;
    $('#f-sub').textContent = (p.area || '') + ' · due ' + money(F.bills.reduce(function (a, b) { return a + b.available; }, 0));
    var modes = (S.pack && S.pack.boot.paymentModes) || ['Cash', 'UPI', 'NEFT', 'RTGS', 'Cheque', 'Bank Transfer'];
    $('#f-mode').innerHTML = modes.map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('');
    var pl = editItem ? editItem.payload : {};
    $('#f-amount').value = pl.amount || ''; $('#f-mode').value = pl.mode || modes[0]; $('#f-ref').value = pl.reference || '';
    $('#f-bank').value = pl.bankName || ''; $('#f-chqdate').value = pl.chequeDate || ''; $('#f-rem').value = pl.remarks || '';
    $('#f-adv').checked = !!pl.advanceRequested; $('#f-err').textContent = editItem && editItem.error ? 'Portal said: ' + editItem.error : '';
    (pl.allocations || []).forEach(function (a) { F.sel[a.billNo] = a.amount; });
    F.manual = !!(pl.allocations && pl.allocations.length);
    if (pl.proof && pl.proof.base64) F.proof = pl.proof;
    $('#f-photo').value = ''; $('#f-photo-img').hidden = !F.proof; if (F.proof) $('#f-photo-img').src = 'data:' + F.proof.mimeType + ';base64,' + F.proof.base64;
    $('#f-photo-t').textContent = F.proof ? '📷 Change photo' : '📷 Take photo or choose screenshot';
    modeChanged(); drawBills();
    $('#sheet').hidden = false; setTimeout(function () { $('#f-amount').focus(); }, 50);
  }
  function modeChanged() {
    var m = $('#f-mode').value, cash = isCash(m), chq = /cheque/i.test(m);
    $('#f-ref-l').textContent = cash ? 'Cash receipt no.' : chq ? 'Cheque no. (6 digits)' : 'UTR / UPI reference';
    $('#f-ref').inputMode = chq ? 'numeric' : 'text';
    $('#f-chq').hidden = !chq;
    $('#f-proof-w').hidden = cash;
  }
  $('#f-mode').onchange = modeChanged;
  function autoFill() {
    var left = r2(+$('#f-amount').value || 0); F.sel = {};
    F.bills.forEach(function (b) { if (left <= 0) return; var a = Math.min(left, b.available); F.sel[b.billNo] = r2(a); left = r2(left - a); });
  }
  function allocated() { return r2(Object.keys(F.sel).reduce(function (a, k) { return a + (+F.sel[k] || 0); }, 0)); }
  function drawBills() {
    $('#f-bills').innerHTML = F.bills.length ? F.bills.map(function (b) {
      var on = F.sel[b.billNo] !== undefined;
      return '<label class="bill' + (on ? ' on' : '') + '"><input type="checkbox" data-b="' + esc(b.billNo) + '"' + (on ? ' checked' : '') + '><div><div class="b-no">' + esc(b.billNo) + '</div><div class="small muted">' + fdate(b.billDate) + ' · due ' + money(b.available) + '</div></div>' +
        '<input type="number" inputmode="decimal" step="0.01" min="0" data-ba="' + esc(b.billNo) + '" value="' + (on ? F.sel[b.billNo] : '') + '" placeholder="0"' + (on ? '' : ' disabled') + '></label>';
    }).join('') : '<div class="small muted">No open bills on this phone for this customer. The amount will be recorded as advance.</div>';
    $$('#f-bills [data-b]').forEach(function (c) {
      c.onchange = function () {
        var b = c.getAttribute('data-b'); F.manual = true;
        if (c.checked) { var bill = F.bills.filter(function (x) { return x.billNo === b; })[0]; var left = r2((+$('#f-amount').value || 0) - allocated()); F.sel[b] = r2(Math.max(0, Math.min(bill.available, left > 0 ? left : bill.available))); }
        else delete F.sel[b];
        drawBills();
      };
    });
    $$('#f-bills [data-ba]').forEach(function (inp) { inp.oninput = function () { F.manual = true; F.sel[inp.getAttribute('data-ba')] = r2(+inp.value || 0); drawAlloc(); }; });
    drawAlloc();
  }
  function drawAlloc() {
    var amt = r2(+$('#f-amount').value || 0), al = allocated(), rem = r2(amt - al);
    $('#f-alloc').innerHTML = 'Against bills <b>' + money(al) + '</b>' + (rem > 0.005 ? ' · not against a bill <b>' + money(rem) + '</b>' : rem < -0.005 ? ' · <span class="err">' + money(-rem) + ' more than received</span>' : ' ✓');
    $('#f-adv-w').hidden = !(rem > 0.005);
  }
  $('#f-amount').oninput = function () { if (!F.manual) autoFill(); drawBills(); };
  $('#f-auto').onclick = function () { F.manual = false; autoFill(); drawBills(); };
  $('#f-photo').onchange = function () {
    var f = this.files && this.files[0]; if (!f) return;
    shrink(f).then(function (p) { F.proof = p; $('#f-photo-img').src = 'data:' + p.mimeType + ';base64,' + p.base64; $('#f-photo-img').hidden = false; $('#f-photo-t').textContent = '📷 Change photo'; })
      .catch(function () { toast('Could not read this picture. Try another.', 'err'); });
  };
  function shrink(file) {   // phone photos are large: keep the longest side at 1400 px, JPEG 75 %
    return new Promise(function (resolve, reject) {
      var rd = new FileReader();
      rd.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 1400, w = img.width, h = img.height, k = Math.min(1, max / Math.max(w, h));
          var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve({ name: (file.name || 'proof').replace(/\.[^.]+$/, '') + '.jpg', mimeType: 'image/jpeg', base64: c.toDataURL('image/jpeg', 0.75).split(',')[1] });
        };
        img.onerror = reject; img.src = rd.result;
      };
      rd.onerror = reject; rd.readAsDataURL(file);
    });
  }
  $$('#sheet [data-close], #menu [data-close]').forEach(function (b) { b.onclick = function () { b.closest('.sheet').hidden = true; }; });
  $('#f-save').onclick = function () {
    var amt = r2(+$('#f-amount').value || 0), mode = $('#f-mode').value, ref = $('#f-ref').value.trim(), cash = isCash(mode), chq = /cheque/i.test(mode);
    var allocs = Object.keys(F.sel).map(function (k) { return { billNo: k, amount: r2(F.sel[k]) }; }).filter(function (a) { return a.amount > 0; });
    var al = allocated(), rem = r2(amt - al), p = [];
    if (!(amt > 0)) p.push('Enter the amount received.');
    if (cash && !ref) p.push('Enter the cash receipt number.');
    if (!cash && ref.length < 4) p.push('Enter the payment reference (UTR / cheque no.).');
    if (chq && !/^\d{6}$/.test(ref.replace(/\s/g, ''))) p.push('Cheque number must be 6 digits.');
    if (chq && !$('#f-bank').value.trim()) p.push('Enter the bank name.');
    if (chq && !$('#f-chqdate').value) p.push('Enter the cheque date.');
    if (chq && !allocs.length) p.push('A cheque must be adjusted against at least one bill.');
    F.bills.forEach(function (b) { if ((F.sel[b.billNo] || 0) > b.available + 0.005) p.push('Bill ' + b.billNo + ': more than due (' + money(b.available) + ').'); });
    if (rem < -0.005) p.push('Bills total is more than the amount received.');
    if (rem > 0.005 && !$('#f-adv').checked) p.push('Put the full amount against bills, or tick "Record the balance as advance".');
    if (!cash && S.pack && S.pack.boot.proofRequiredNonCash && !F.proof) p.push('Add the payment proof photo.');
    if (p.length) { $('#f-err').textContent = p.join('\n'); return; }
    var now = new Date();
    var item = F.edit || { clientKey: newKey(), username: S.sess.username, party: F.party, savedAt: now.toISOString(), savedAtText: stamp(now), collectedOn: ymd(now), savedOffline: !online() };
    item.status = 'waiting'; item.error = '';
    item.payload = { collectionDate: item.collectedOn, party: F.party, amount: amt, mode: mode, reference: ref, bankName: chq ? $('#f-bank').value.trim() : '', chequeDate: chq ? $('#f-chqdate').value : '',
      remarks: $('#f-rem').value.trim(), allocations: allocs, advanceRequested: rem > 0.005, proof: cash ? null : F.proof };
    Q.put(item).then(function () { return Q.all(); }).then(function (l) {
      S.items = l; $('#sheet').hidden = true;
      toast(online() ? 'Saved – sending to the office…' : 'Saved on the phone. It will be sent when internet returns.', 'ok');
      renderMain();
      return syncNow();
    }).catch(function (e) { $('#f-err').textContent = 'Could not save on the phone: ' + e.message; });
  };

  // ---------- menu ----------
  $('#menu-btn').onclick = function () {
    $('#m-install').hidden = !S.installEvt;
    $('#m-info').textContent = 'Logged in as ' + (S.sess ? S.sess.username : '') + (S.sess ? ' · login valid till ' + stamp(new Date(S.sess.exp)) : '');
    $('#menu').hidden = false;
  };
  $('#m-refresh').onclick = function () { $('#menu').hidden = true; if (!online()) { toast('No internet – the list will update when you are online.', 'err'); return; } refreshPack(true); };
  $('#m-install').onclick = function () { $('#menu').hidden = true; install(); };
  $('#m-link').onclick = function () { $('#menu').hidden = true; K.get('apiUrl').then(function (u) { $('#setup-url').value = u || self.AP_API_URL || ''; show('setup'); }); };
  $('#m-logout').onclick = function () {
    var unsent = S.items.filter(function (i) { return i.status !== 'sent' && i.username === S.sess.username; }).length;
    if (!confirm(unsent ? unsent + ' collection(s) are not sent yet. They stay on this phone and are sent after you log in again. Log out?' : 'Log out?')) return;
    var tok = S.sess.token;
    if (online()) APSync.call('logout', {}, tok).catch(function () {});
    S.sess = null; S.pack = null; S.needLogin = false;
    Promise.all([K.del('session'), K.del('pack')]).then(function () { $('#menu').hidden = true; $('#who').textContent = ''; showLogin(); });
  };
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); S.installEvt = e; renderMain(); });
  function install() { if (!S.installEvt) return; S.installEvt.prompt(); S.installEvt.userChoice.then(function () { S.installEvt = null; renderMain(); }); }

  start();
})();
