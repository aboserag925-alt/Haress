(function () {
  'use strict';
  /* Every view has its own address. The Worker serves the same page for these paths
     (V3_VIEW_PATH in src/worker/index.js); this file opens the matching view and keeps the
     address bar in step when the visitor moves between views. */
  var SITE = 'استراحة أهل الأثر';
  var ROUTES = [
    ['sched', '/v3/', 'الرئيسية'], ['prayers', '/v3/worship', 'المواقيت'], ['qibla', '/v3/worship/qibla', 'القبلة'],
    ['adhkar', '/v3/worship/adhkar', 'الأذكار'], ['media', '/v3/library', 'المكتبة'], ['archive', '/v3/sections', 'الأقسام'],
    ['q', '/v3/questions', 'السؤال'], ['answered', '/v3/questions/answered', 'الأسئلة والأجوبة'], ['about', '/v3/council', 'عن المجلس'], ['account', '/v3/account', 'حسابي'],
    ['suggestions', '/v3/suggestions', 'اقتراحات'], ['sponsors', '/v3/sponsors', 'الرعاة'], ['greats', '/v3/greats', 'عظماء الإسلام'],
    ['tgaudio', '/v3/lectures', 'التسجيلات الصوتية'], ['members', '/v3/members', 'قسم المشتركين']
  ];
  var LIBRARY_LEVELS = [['/v3/library/hadith', 'كتب الحديث'], ['/v3/library/hadith/bukhari', 'صحيح البخاري']];
  var byPath = {}, byId = {};
  ROUTES.forEach(function (r) { byPath[r[1]] = r; byId[r[0]] = r; });
  function clean(path) { return path.length > 1 ? path.replace(/\/+$/, '') : path; }
  function normal(path) { var p = clean(path); return p === '/v3' ? '/v3/' : p; }
  function levelFor(path) { for (var i = 0; i < LIBRARY_LEVELS.length; i++) if (LIBRARY_LEVELS[i][0] === path) return LIBRARY_LEVELS[i]; return null; }
  var quiet = false;

  function go(id) {
    quiet = true;
    window.dispatchEvent(new CustomEvent('haress-v3:navigate', { detail: id }));
    quiet = false;
  }
  function openCollection(level, tries) {
    var toggle = document.querySelector('.v3-collection-toggle[aria-controls="v3-collection-bukhari"]');
    if (!toggle) { if (tries > 0) setTimeout(function () { openCollection(level, tries - 1); }, 250); return; }
    if (level === 2 && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
    (level === 2 ? toggle : (toggle.closest('.v3-collection') || toggle).parentElement).scrollIntoView({ behavior: 'auto', block: 'start' });
  }
  function apply(path) {
    var level = levelFor(path), route = byPath[path];
    if (level) {
      go('media');
      openCollection(level === LIBRARY_LEVELS[1] ? 2 : 1, 32);
      document.title = level[1] + ' | ' + SITE;
    } else if (route) {
      go(route[0]);
      document.title = route[0] === 'sched' ? SITE + ' | مجلس العلم والذكر' : route[2] + ' | ' + SITE;
    }
  }
  window.addEventListener('haress-v3:navigate', function (event) {
    if (quiet) return;
    var route = byId[event.detail]; if (!route) return;
    // Internal pages have the home section stripped by the Worker.
    if (event.detail === 'sched' && !document.getElementById('dailyHome')) {
      location.assign(route[1]);
      return;
    }
    if (normal(location.pathname) !== route[1]) history.pushState({ view: route[0] }, '', route[1] + location.search);
    document.title = route[0] === 'sched' ? SITE + ' | مجلس العلم والذكر' : route[2] + ' | ' + SITE;
  });
  window.addEventListener('popstate', function () { apply(normal(location.pathname)); });
  var start = normal(location.pathname);
  if (start !== '/v3/' && (byPath[start] || levelFor(start))) apply(start);
})();
