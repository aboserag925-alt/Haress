/* Telegram audio list (links only, no hosting). Hidden unless PUBLISHED is true (needs the sheikh's approval)
   or the page is opened with ?audio=preview. Reads /api/telegram-library?type=audio&pages=12 and shows buttons that open Telegram. */
(function () {
  'use strict';
  var PUBLISHED = false;
  function enabled() {
    if (PUBLISHED) return true;
    try { return new URLSearchParams(location.search).get('audio') === 'preview'; } catch (e) { return false; }
  }
  function safeItems(data) {
    var list = data && Array.isArray(data.items) ? data.items : [];
    return list.filter(function (i) {
      return i && i.type === 'audio' && typeof i.title === 'string' && i.title && /^https:\/\/t\.me\/[A-Za-z0-9_]+\/\d+$/.test(i.url || '');
    });
  }
  function button(item) {
    var a = document.createElement('a');
    a.className = 'outline-action greats-btn';
    a.href = item.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = item.title + ' \u2197';
    return a;
  }
  function init() {
    if (!enabled()) return;
    var nav = document.getElementById('t12'), sec = document.getElementById('tgaudio'), grid = document.getElementById('tgaudioItems'), count = document.getElementById('tgaudioCount');
    if (!nav || !sec || !grid) return;
    nav.hidden = false;
    var open = function () { nav.click(); };
    if (document.readyState === 'complete') open(); else window.addEventListener('load', open);
    fetch('/api/telegram-library?type=audio&pages=12', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var items = safeItems(data);
        if (count) count.textContent = items.length;
        if (!items.length) { grid.textContent = 'لا توجد تسجيلات صوتية بعد.'; return; }
        items.forEach(function (i) { grid.appendChild(button(i)); });
      })
      .catch(function () { grid.textContent = 'تعذّر تحميل القائمة الآن.'; });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { safeItems: safeItems, isPublished: function () { return PUBLISHED; } };
})();
