/* Telegram audio list (links only, no hosting). Section is shown to all visitors (PUBLISHED is true).
   ?audio=preview still opens the section on load. Reads /api/telegram-library?type=audio&pages=15 and shows a dropdown
   of rows: title, duration (when Telegram shows it) and a round play button that opens the post in Telegram. */
(function () {
  'use strict';
  var PUBLISHED = true;
  function enabled() {
    if (PUBLISHED) return true;
    try { return new URLSearchParams(location.search).get('audio') === 'preview'; } catch (e) { return false; }
  }
  function safeItems(data) {
    var list = data && Array.isArray(data.items) ? data.items : [];
    return list.filter(function (i) {
      return i && i.type === 'audio' && typeof i.title === 'string' && i.title && /^https:\/\/t\.me\/[A-Za-z0-9_]+\/\d+$/.test(i.url || '');
    }).map(function (i) {
      return { title: i.title, by: typeof i.by === 'string' ? i.by.slice(0, 80) : '', url: i.url, duration: /^(\d{1,2}:)?\d{1,2}:\d{2}$/.test(i.duration || '') ? i.duration : '' };
    });
  }
  function majlisNo(title) {
    var t = String(title || '').replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 1632; });
    if (!/(مسلم|المجلس|مجلس|محلس)/.test(t) || /البخاري/.test(t)) return null;
    var m = t.match(/(\d{1,3})(?!.*\d)/);
    return m ? parseInt(m[1], 10) : null;
  }
  function postId(i) { var m = /\/(\d+)$/.exec(i.url || ''); return m ? parseInt(m[1], 10) : 0; }
  /* Majlis number ascending (ties by post order); titles without one follow, in post order. */
  function sortItems(items) {
    return items.slice().sort(function (a, b) {
      var x = majlisNo(a.title), y = majlisNo(b.title);
      if (x !== null && y !== null) return x - y || postId(a) - postId(b);
      if (x !== null) return -1;
      if (y !== null) return 1;
      return postId(a) - postId(b);
    });
  }
  function row(item) {
    var el = document.createElement('div');
    el.className = 'tga-row';
    el.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,.08)';
    var info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0';
    var t = document.createElement('div');
    t.className = 'tga-title'; t.style.fontWeight = '600'; t.textContent = item.title;
    info.appendChild(t);
    if (item.by) {
      var b = document.createElement('div');
      b.className = 'tga-by'; b.style.opacity = '.7'; b.textContent = item.by;
      info.appendChild(b);
    }
    if (item.duration) {
      var d = document.createElement('div');
      d.className = 'tga-dur'; d.style.opacity = '.7'; d.textContent = item.duration;
      info.appendChild(d);
    }
    var play = document.createElement('a');
    play.className = 'tga-play'; play.href = item.url; play.target = '_blank'; play.rel = 'noopener noreferrer';
    play.setAttribute('aria-label', 'المصدر على تيليجرام: ' + item.title);
    play.title = 'المصدر على تيليجرام';
    play.textContent = '\u2197';
    play.style.cssText = 'flex:none;width:44px;height:44px;border-radius:50%;background:#3f8fd2;color:#fff;display:flex;align-items:center;justify-content:center;text-decoration:none;font-size:18px';
    el.appendChild(info); el.appendChild(play);
    /* Optional in-site player: only when the audio index is published and lists this post. */
    if (typeof window !== 'undefined' && window.HaressInlineAudio) window.HaressInlineAudio.decorate(el, postId(item));
    return el;
  }
  var AUDIO_URL = '/api/telegram-library?type=audio&pages=10';
  /* One request per page view. Starts on the first call, retries only after an empty or failed answer. */
  function makeLazyLoader(fetcher, ui) {
    var state = 'idle';
    return function () {
      if (state !== 'idle') return;
      state = 'loading';
      ui.start();
      Promise.resolve().then(fetcher).then(function (data) { state = ui.done(data) ? 'done' : 'idle'; }, function () { state = 'idle'; ui.fail(); });
    };
  }
  function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }
  function init() {
    if (!enabled()) return;
    var nav = document.getElementById('t12'), sec = document.getElementById('tgaudio'), list = document.getElementById('tgaudioItems'), count = document.getElementById('tgaudioCount');
    if (!nav || !sec || !list) return;
    nav.hidden = false;
    var open = function () { nav.click(); };
    var preview = false;
    try { preview = new URLSearchParams(location.search).get('audio') === 'preview'; } catch (e) { preview = false; }
    if (preview) { if (document.readyState === 'complete') open(); else window.addEventListener('load', open); }
    /* Lazy: the list loads once, the first time the section is opened (nav tap), not on every page load. */
    var load = makeLazyLoader(function () { return fetch(AUDIO_URL, { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }); }, {
      start: function () { list.textContent = 'جارٍ التحميل…'; },
      done: function (data) {
        var items = sortItems(safeItems(data));
        list.textContent = '';
        if (count) count.textContent = arDigits(items.length);
        if (!items.length) { list.textContent = 'لا توجد تسجيلات صوتية بعد.'; return false; }
        items.forEach(function (i) { list.appendChild(row(i)); });
        return true;
      },
      fail: function () { list.textContent = 'تعذّر تحميل القائمة الآن.'; }
    });
    nav.addEventListener('click', load);
    /* الوصول المباشر إلى /v3/lectures يفتح العرض دون نقر على زر القائمة، فتُحمَّل القائمة مع فتح العرض أيضًا. */
    window.addEventListener('haress-v3:navigate', function (event) { if (event.detail === 'tgaudio') load(); });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { makeLazyLoader: makeLazyLoader, AUDIO_URL: AUDIO_URL, safeItems: safeItems, sortItems: sortItems, majlisNo: majlisNo, isPublished: function () { return PUBLISHED; } };
})();
