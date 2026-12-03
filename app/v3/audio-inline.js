/* In-site play for Telegram audio rows. A row gets a "play here" button only when
   /v3/archive-audio.json is published (published === true) and lists a file for that Telegram post id.
   The audio element is created on tap, preload none, and the file URL is built by HaressLibraryMedia
   (fixed GitHub release base), never taken from the page. Otherwise the row stays link-only. */
(function () {
  'use strict';
  var mapPromise = null;
  function loadMap() {
    if (mapPromise) return mapPromise;
    mapPromise = Promise.resolve().then(function () {
      if (typeof fetch !== 'function') return {};
      return fetch('/v3/archive-audio.json', { credentials: 'omit', headers: { Accept: 'application/json' } });
    }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (data) {
      return indexByPost(data, typeof window !== 'undefined' ? window.HaressLibraryMedia : null);
    }).catch(function () { return {}; });
    return mapPromise;
  }
  function indexByPost(data, media) {
    var out = {};
    if (!data || data.published !== true || !Array.isArray(data.items) || !media || !media.archiveAudioItems) return out;
    var entries = data.items.filter(function (e) { return e && Number(e.telegramId) > 0; });
    var items = media.archiveAudioItems({ published: true, items: entries });
    items.forEach(function (it) {
      var m = /^release:(.+)$/.exec(it.id || '');
      if (!m) return;
      var entry = entries.filter(function (e) { return e.release === true && e.file === m[1]; })[0];
      if (!entry) return;
      out[Number(entry.telegramId)] = it;
      (Array.isArray(entry.alsoTelegramIds) ? entry.alsoTelegramIds : []).forEach(function (x) { if (Number(x) > 0) out[Number(x)] = it; });
    });
    return out;
  }
  function decorate(row, postId) {
    return loadMap().then(function (map) {
      var item = map[Number(postId)];
      if (!item || !row || row.querySelector('.tga-inline')) return false;
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'tga-inline';
      btn.textContent = 'تشغيل هنا'; btn.setAttribute('aria-label', 'تشغيل داخل الموقع: ' + item.title);
      btn.style.cssText = 'flex:none;min-height:44px;padding:0 14px;border-radius:22px;border:0;background:#c8932a;color:#fff;font:inherit;font-weight:700;cursor:pointer';
      btn.addEventListener('click', function () {
        var existing = row.querySelector('audio');
        if (existing) { if (existing.paused) existing.play().catch(function () {}); else existing.pause(); return; }
        var audio = document.createElement('audio');
        audio.controls = true; audio.preload = 'metadata'; audio.src = item.url;
        audio.setAttribute('aria-label', item.title); audio.style.cssText = 'width:100%;flex-basis:100%;margin-top:8px';
        audio.addEventListener('error', function () { btn.textContent = 'تعذر التشغيل هنا، استخدم رابط تيليجرام'; });
        row.style.flexWrap = 'wrap'; row.appendChild(audio);
        audio.play().catch(function () {});
      });
      row.insertBefore(btn, row.querySelector('.tga-play'));
      return true;
    });
  }
  var api = { decorate: decorate, indexByPost: indexByPost, loadMap: loadMap };
  if (typeof window !== 'undefined') window.HaressInlineAudio = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
