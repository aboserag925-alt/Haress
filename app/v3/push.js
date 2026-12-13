/* Opt-in web push through OneSignal. Fully off until AHL_ONESIGNAL_APP_ID is set.
   A small soft prompt (allow / later) shows after a short delay; nothing from OneSignal loads and no browser prompt shows until the visitor taps allow. Dismissal is remembered for 14 days. */
(function (root) {
  'use strict';
  var SDK = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
  function appId() { return String(root.AHL_ONESIGNAL_APP_ID || '').trim(); }
  function supported() { return !!(root.navigator && 'serviceWorker' in root.navigator && 'Notification' in root); }
  function loadSdk() {
    if (root.__ahlOsPromise) return root.__ahlOsPromise;
    root.__ahlOsPromise = new Promise(function (resolve, reject) {
      if (root.__ahlOsLoaded) return resolve();
      root.OneSignalDeferred = root.OneSignalDeferred || [];
      var s = document.createElement('script'); s.src = SDK; s.defer = true; s.setAttribute('data-ahl-onesignal', '1');
      s.onload = function () { root.__ahlOsLoaded = true; resolve(); };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        root.__ahlOsPromise = null;
        reject(new Error('onesignal'));
      };
      document.head.appendChild(s);
    });
    return root.__ahlOsPromise;
  }
  function withOneSignal(fn) { root.OneSignalDeferred.push(fn); }
  async function useOneSignal(operation) {
    await loadSdk();
    return new Promise(function (resolve, reject) {
      withOneSignal(async function (OneSignal) {
        try {
          if (!root.__ahlOsInit) {
            root.__ahlOsInit = OneSignal.init({ appId: appId(), serviceWorkerPath: '/OneSignalSDK.sw.js', serviceWorkerParam: { scope: '/' }, allowLocalhostAsSecureOrigin: false });
          }
          await root.__ahlOsInit;
        } catch (error) { root.__ahlOsInit = null; reject(error); return; }
        try { resolve(await operation(OneSignal)); } catch (error) { reject(error); }
      });
    });
  }
  function subscribe() {
    return useOneSignal(async function (OneSignal) {
      await OneSignal.Notifications.requestPermission();
      return !!OneSignal.Notifications.permission;
    });
  }
  function setSeriesFollow(tag, follow) {
    if (!/^haress_series_[a-z0-9_-]{1,64}$/.test(tag)) return Promise.reject(new Error('invalid series'));
    return useOneSignal(async function (OneSignal) {
      if (follow) {
        if (!OneSignal.Notifications.permission) await OneSignal.Notifications.requestPermission();
        if (!OneSignal.Notifications.permission) return false;
        await OneSignal.User.PushSubscription.optIn();
        await OneSignal.User.addTag(tag, '1');
      } else {
        await OneSignal.User.removeTag(tag);
      }
      return true;
    });
  }
  var seriesPush = {
    available: function () { return !!appId() && supported(); },
    followed: function (tag) {
      if (root.Notification.permission !== 'granted') return Promise.resolve(false);
      return useOneSignal(function (OneSignal) { return OneSignal.User.getTags()[tag] === '1'; });
    },
    setFollowed: setSeriesFollow
  };
  root.HaressSeriesPush = seriesPush;
  var DISMISS_KEY = 'ahl_push_dismissed', DISMISS_DAYS = 14, PROMPT_DELAY_MS = 8000;
  function dismissedRecently() {
    try {
      var t = Number(root.localStorage.getItem(DISMISS_KEY) || 0);
      return t > 0 && (Date.now() - t) < DISMISS_DAYS * 86400000;
    } catch (e) { return false; }
  }
  function rememberDismiss() { try { root.localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) {} }
  function shouldPrompt() {
    return !!appId() && supported() && root.Notification.permission === 'default' && !dismissedRecently();
  }
  function showSoftPrompt() {
    if (!shouldPrompt() || document.getElementById('pushSoft')) return;
    var bar = document.createElement('div');
    bar.id = 'pushSoft'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'تنبيهات الدروس والبث'); bar.dir = 'rtl';
    bar.style.cssText = 'position:fixed;z-index:50;inset-inline:12px;bottom:12px;max-width:420px;margin-inline:auto;padding:12px 14px;padding-inline-start:40px;border-radius:14px;background:#fff;color:#1f2a24;box-shadow:0 6px 24px rgba(0,0,0,.22);font:15px/1.6 inherit;display:flex;gap:10px;align-items:center;flex-wrap:wrap';
    var msg = document.createElement('span');
    msg.textContent = 'هل تريد أن يصلك تنبيه بالدروس الجديدة والبث؟'; msg.style.cssText = 'flex:1 1 180px';
    var ok = document.createElement('button'); ok.type = 'button'; ok.textContent = 'تفعيل';
    ok.style.cssText = 'padding:8px 16px;border:0;border-radius:10px;background:#1f5d3a;color:#fff;font:inherit;cursor:pointer';
    var no = document.createElement('button'); no.type = 'button'; no.textContent = 'لاحقًا';
    no.style.cssText = 'padding:8px 12px;border:0;border-radius:10px;background:transparent;color:#555;font:inherit;cursor:pointer';
    // The bar is fixed to the bottom of the screen, so reserve its height at the end of the page
    // while it is open (text is never hidden behind it) and give the space back when it closes.
    var basePad = document.body.style.paddingBottom;
    // It floats over the page, so it steps out of the way once someone scrolls into the list.
    function onScroll() { bar.style.display = root.scrollY > 160 ? 'none' : 'flex'; }
    root.addEventListener('scroll', onScroll, { passive: true });
    function close() {
      document.removeEventListener('keydown', onKey);
      root.removeEventListener('scroll', onScroll);
      document.body.style.paddingBottom = basePad;
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    }
    function onKey(e) { if (e.key === 'Escape') { rememberDismiss(); close(); } }
    var x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'إغلاق');
    x.style.cssText = 'position:absolute;top:2px;inset-inline-start:6px;width:32px;height:32px;border:0;background:transparent;color:#555;font:22px/1 inherit;cursor:pointer';
    x.addEventListener('click', function () { rememberDismiss(); close(); });
    document.addEventListener('keydown', onKey);
    no.addEventListener('click', function () { rememberDismiss(); close(); });
    ok.addEventListener('click', function () {
      ok.disabled = true;
      subscribe().then(function (granted) { if (!granted) rememberDismiss(); close(); }, function () { rememberDismiss(); close(); });
    });
    bar.appendChild(x); bar.appendChild(msg); bar.appendChild(ok); bar.appendChild(no);
    document.body.appendChild(bar);
    onScroll();
    document.body.style.paddingBottom = 'calc(' + (basePad || '0px') + ' + ' + (bar.offsetHeight + 24) + 'px)';
  }
  function init() {
    var btn = document.getElementById('pushBtn');
    if (!appId() || !supported()) return;
    if (btn) {
      btn.hidden = false;
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          var granted = await subscribe();
          btn.textContent = granted ? 'التنبيهات مفعّلة ✓' : 'تنبيهات الدروس والبث';
        } catch (e) { btn.textContent = 'تعذر تفعيل التنبيهات'; }
        btn.disabled = false;
      });
    }
    if (shouldPrompt()) setTimeout(showSoftPrompt, PROMPT_DELAY_MS);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { seriesPush: seriesPush, loadSdk: loadSdk, subscribe: subscribe, appId: appId, supported: supported, dismissedRecently: dismissedRecently, shouldPrompt: shouldPrompt };
})(typeof window !== 'undefined' ? window : globalThis);
