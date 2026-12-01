/* Subscription screen PREVIEW. Hidden unless the page is opened with ?sub=preview.
   No payment, no network, no storage: it only shows the transfer number and a copy button. */
(function () {
  'use strict';
  var NUMBER = '01001965665';
  var NAMES = { instapay: 'إنستا باي · د. خالد الحارس', vodafone: 'فودافون كاش · د. خالد الحارس' };
  function enabled() {
    try { return new URLSearchParams(location.search).get('sub') === 'preview'; } catch (e) { return false; }
  }
  function init() {
    if (!enabled()) return;
    var nav = document.getElementById('t10'), sec = document.getElementById('subscribe');
    if (!nav || !sec) return;
    nav.hidden = false;
    var name = document.getElementById('subMethodName'), num = document.getElementById('subNumber');
    num.textContent = NUMBER;
    document.querySelectorAll('input[name="subMethod"]').forEach(function (r) {
      r.addEventListener('change', function () { name.textContent = NAMES[r.value] || NAMES.instapay; });
    });
    document.getElementById('subCopy').addEventListener('click', function () {
      var msg = document.getElementById('subCopyMsg');
      (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(NUMBER) : Promise.reject())
        .then(function () { msg.textContent = 'تم نسخ الرقم.'; }, function () { msg.textContent = 'تعذر النسخ. انسخ الرقم يدويًا.'; });
    });
    var open = function () { nav.click(); };
    if (document.readyState === 'complete') open(); else window.addEventListener('load', open);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { NUMBER: NUMBER, NAMES: NAMES };
})();
