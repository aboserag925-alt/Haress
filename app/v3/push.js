/* Opt-in web push through OneSignal. Fully off until AHL_ONESIGNAL_APP_ID is set.
   Nothing loads and no prompt shows until the visitor taps the button. */
(function (root) {
  'use strict';
  var SDK = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
  function appId() { return String(root.AHL_ONESIGNAL_APP_ID || '').trim(); }
  function supported() { return !!(root.navigator && 'serviceWorker' in root.navigator && 'Notification' in root); }
  function loadSdk() {
    return new Promise(function (resolve, reject) {
      if (root.OneSignalDeferred && root.__ahlOsLoaded) return resolve();
      root.OneSignalDeferred = root.OneSignalDeferred || [];
      var s = document.createElement('script'); s.src = SDK; s.defer = true;
      s.onload = function () { root.__ahlOsLoaded = true; resolve(); };
      s.onerror = function () { reject(new Error('onesignal')); };
      document.head.appendChild(s);
    });
  }
  function withOneSignal(fn) { root.OneSignalDeferred.push(fn); }
  function init() {
    var btn = document.getElementById('pushBtn');
    if (!btn || !appId() || !supported()) return;
    btn.hidden = false;
    btn.addEventListener('click', async function () {
      btn.disabled = true;
      try {
        await loadSdk();
        withOneSignal(async function (OneSignal) {
          try {
            await OneSignal.init({ appId: appId(), serviceWorkerPath: '/OneSignalSDK.sw.js', serviceWorkerParam: { scope: '/' }, allowLocalhostAsSecureOrigin: false });
            await OneSignal.Notifications.requestPermission();
            btn.textContent = OneSignal.Notifications.permission ? 'التنبيهات مفعّلة ✓' : 'تنبيهات الدروس والبث';
          } catch (e) { btn.textContent = 'تعذر تفعيل التنبيهات'; }
          btn.disabled = false;
        });
      } catch (e) { btn.textContent = 'تعذر تحميل التنبيهات'; btn.disabled = false; }
    });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { appId: appId, supported: supported };
})(typeof window !== 'undefined' ? window : globalThis);
