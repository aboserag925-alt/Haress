(function () {
  'use strict';
  var drawer = document.getElementById('siteDrawer'), opener = document.getElementById('drawerOpen');
  if (!drawer || !opener) return;
  var panel = drawer.querySelector('.drawer-panel');
  function sync() {
    var active = document.querySelector('.side-nav .nav-item.is-active[data-v3-target]');
    var current = active ? active.getAttribute('data-v3-target') : '';
    drawer.querySelectorAll('.drawer-link, .drawer-ask').forEach(function (link) {
      var id = link.getAttribute('data-v3-target');
      var side = id ? document.querySelector('.side-nav .nav-item[data-v3-target="' + id + '"]') : null;
      if (side && link.classList.contains('drawer-link')) link.hidden = side.hidden;
      var on = id && id === current;
      link.classList.toggle('is-current', !!on);
      if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
  }
  function open() {
    sync(); drawer.hidden = false; opener.setAttribute('aria-expanded', 'true');
    document.body.classList.add('drawer-is-open');
    requestAnimationFrame(function () { drawer.classList.add('is-open'); });
    var close = drawer.querySelector('.drawer-close'); if (close) close.focus();
  }
  function close(restore) {
    if (drawer.hidden) return;
    drawer.classList.remove('is-open'); opener.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('drawer-is-open');
    var done = function () { drawer.hidden = true; };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) done(); else setTimeout(done, 220);
    if (restore) opener.focus({ preventScroll: true });
  }
  opener.addEventListener('click', open);
  drawer.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-drawer-close], .drawer-link, .drawer-ask');
    if (t) close(t.hasAttribute('data-drawer-close'));
  });
  var theme = document.getElementById('drawerTheme');
  if (theme) theme.addEventListener('click', function () {
    var real = document.querySelector('[data-v3-theme-toggle]'); if (real) real.click();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !drawer.hidden) { close(true); return; }
    if (e.key === 'Tab' && !drawer.hidden) {
      var f = panel.querySelectorAll('button:not([hidden])'); if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  window.addEventListener('resize', function () { if (window.innerWidth > 680) close(false); });
})();
