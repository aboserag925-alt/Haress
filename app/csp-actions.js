/*
 * Click actions for the pages that used to carry inline onclick handlers.
 *
 * The Content-Security-Policy has no 'unsafe-inline' for scripts, so an inline onclick attribute
 * would be dropped by the browser. The markup names the action in a data attribute instead and one
 * delegated listener here runs it, which also covers elements that are added to the page later.
 *
 * Actions map to the functions the pages already define:
 *   data-csp-show="sched"        -> window.show('sched')            (app.js / v3-runtime.js)
 *   data-csp-href="/v3/contact.html" -> navigate
 *   data-csp-action="share"      -> window.share()
 *   data-csp-action="copy-question" -> window.copyQ()
 *   data-csp-action="install"    -> window.install()
 *   data-csp-action="copy-support" -> window.copySupportNumber(element)
 *   data-csp-action="support-dialog" -> <dialog id="supportDialog">.showModal()
 *   data-csp-action="reload"     -> location.reload()
 *   data-csp-action="toggle-menu" / "close-menu" -> window.toggleSiteMenu() / closeSiteMenu()
 */
(function () {
  'use strict';

  function runAction(name, element) {
    switch (name) {
      case 'share':
        if (typeof window.share === 'function') window.share();
        break;
      case 'copy-question':
        if (typeof window.copyQ === 'function') window.copyQ();
        break;
      case 'install':
        if (typeof window.install === 'function') window.install();
        break;
      case 'copy-support':
        if (typeof window.copySupportNumber === 'function') window.copySupportNumber(element);
        break;
      case 'support-dialog': {
        var dialog = document.getElementById('supportDialog');
        if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
        break;
      }
      case 'reload':
        window.location.reload();
        break;
      case 'toggle-menu':
        if (typeof window.toggleSiteMenu === 'function') window.toggleSiteMenu();
        break;
      case 'close-menu':
        if (typeof window.closeSiteMenu === 'function') window.closeSiteMenu();
        break;
      default:
        break;
    }
  }

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    var element = target.closest('[data-csp-show],[data-csp-href],[data-csp-action]');
    if (!element) return;

    var view = element.getAttribute('data-csp-show');
    if (view) {
      if (typeof window.show === 'function') window.show(view);
      return;
    }

    var href = element.getAttribute('data-csp-href');
    if (href) {
      window.location.href = href;
      return;
    }

    runAction(element.getAttribute('data-csp-action'), element);
  });
})();
