/* Android app mode (Trusted Web Activity). The app opens the site with a referrer that starts with
   android-app://com.horass96.haress. That is remembered in sessionStorage only (no persistent storage,
   no cookie), so a normal browser tab never gets it. When a link crosses between horrass96.com
   and play.horrass96.com the flag travels as ?app=1 and the target page stores it in its own
   sessionStorage. In app mode every subscription, price and payment surface is hidden. */
(function () {
  var APP_REFERRER = 'android-app://com.horass96.haress';
  var KEY = 'haress-app-mode';
  var HOSTS = ['horrass96.com', 'www.horrass96.com', 'play.horrass96.com'];
  var NEUTRAL = /^\/v3\/(?:subscription|refund|terms)(?:\.html)?\/?$/i;
  var on = false;
  try {
    var fromUrl = new URLSearchParams(location.search).get('app') === '1';
    var fromApp = String(document.referrer || '').indexOf(APP_REFERRER) === 0;
    if (fromUrl || fromApp) sessionStorage.setItem(KEY, '1');
    on = sessionStorage.getItem(KEY) === '1';
  } catch (e) { on = false; }
  if (!on) return;

  var root = document.documentElement;
  root.setAttribute('data-haress-app', 'true');
  var neutral = NEUTRAL.test(location.pathname);
  var css = '[data-haress-web-only],.member-cta,#members,[data-v3-target="members"],[data-v3-target="sponsors"],' +
    '[onclick*="supportDialog"],[onclick*="subscription"],.mobile-support,#supportDialog,.support-dialog,' +
    'a[href*="subscription"],a[href*="/v3/refund"],a[href*="/v3/terms"]{display:none!important}' +
    (neutral ? 'main,body>*:not(script):not(style){visibility:hidden!important}' : '');
  var style = document.createElement('style');
  style.setAttribute('data-haress-app-style', '');
  style.textContent = css;
  (document.head || root).appendChild(style);

  function crossHost(a) {
    try {
      var u = new URL(a.getAttribute('href'), location.href);
      if ((u.protocol !== 'https:' && u.protocol !== 'http:') || HOSTS.indexOf(u.hostname) < 0) return null;
      if (u.hostname === location.hostname) return null;
      return u;
    } catch (e) { return null; }
  }
  function carry(a) {
    var u = crossHost(a);
    if (!u) return;
    u.searchParams.set('app', '1');
    a.setAttribute('href', u.toString());
  }

  function ready() {
    var hidden = document.querySelectorAll('[data-haress-reader-only][hidden]');
    for (var i = 0; i < hidden.length; i++) hidden[i].removeAttribute('hidden');
    var links = document.querySelectorAll('a[href]');
    for (var j = 0; j < links.length; j++) carry(links[j]);
    if (neutral) {
      document.title = 'استراحة أهل الأثر';
      var holder = document.querySelector('main') || document.body;
      while (holder.firstChild) holder.removeChild(holder.firstChild);
      var p = document.createElement('p');
      p.textContent = 'هذه الصفحة غير متاحة في التطبيق.';
      var a = document.createElement('a');
      a.setAttribute('href', '/v3/');
      a.textContent = 'العودة إلى الرئيسية';
      holder.appendChild(p);
      holder.appendChild(a);
      style.textContent = style.textContent.replace(/main,body>\*:not\(script\):not\(style\)\{visibility:hidden!important\}/, '');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
  document.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node.nodeType === 1 && node.tagName !== 'A') node = node.parentNode;
    if (node && node.tagName === 'A') carry(node);
  }, true);
})();
