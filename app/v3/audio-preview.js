/* In-site audio list: every recording plays inside Haress itself, from our own files
   (the Worker serves /audio/<file> from the majalis release; older items stream from
   archive.org). No Telegram link, no Telegram API. Reads /v3/archive-audio.json. */
(function () {
  'use strict';
  var PUBLISHED = true;
  var AUDIO_URL = '/v3/archive-audio.json';
  function enabled() {
    if (PUBLISHED) return true;
    try { return new URLSearchParams(location.search).get('audio') === 'preview'; } catch (e) { return false; }
  }
  function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }
  /* Collection order, then majlis number, then part — the same order the library uses. */
  function order(item) { return Number.isFinite(Number(item && item.groupOrder)) ? Number(item.groupOrder) : 50; }
  function sortItems(items) {
    return (items || []).slice().sort(function (a, b) {
      return order(a) - order(b) ||
        (Number(a.number) || 0) - (Number(b.number) || 0) ||
        (Number(a.part) || 0) - (Number(b.part) || 0) ||
        String(a.title).localeCompare(String(b.title), 'ar');
    });
  }
  /* Only what the site can play: our own /audio/ file, or the archive.org copy of the same majlis. */
  function playable(items) {
    return (items || []).filter(function (i) {
      if (!i || !String(i.title || '').trim()) return false;
      var url = String(i.url || '');
      return /^\/audio\/[^/\\]+\.(mp3|m4a)$/i.test(url) || /^https:\/\/archive\.org\/download\/[^"']+$/i.test(url);
    });
  }
  /* Fallback for pages where the library module has not loaded: read the index directly. */
  function directItems(data) {
    if (!data || data.published !== true || !Array.isArray(data.items)) return [];
    var hidden = {};
    (Array.isArray(data.collections) ? data.collections : []).forEach(function (c) {
      if (c && c.id && c.hidden === true) hidden[String(c.id)] = true;
    });
    var out = [];
    data.items.forEach(function (e) {
      if (!e || typeof e !== 'object' || e.release !== true) return;
      if (hidden[String(e.collection || '')]) return;
      var file = String(e.file || '');
      if (!/^[^/\\]+\.(mp3|m4a)$/i.test(file)) return;
      if (!String(e.title || '').trim()) return;
      out.push({
        title: String(e.title), url: '/audio/' + file, kind: 'audio',
        number: Number(e.number) || 0, part: Number(e.part) || 0, groupOrder: 0,
        durationSeconds: Number(e.durationSeconds) || 0, collectionTitle: ''
      });
    });
    return out;
  }
  function itemsFrom(data) {
    var media = typeof window !== 'undefined' ? window.HaressLibraryMedia : null;
    var items = media && typeof media.archiveAudioItems === 'function' ? media.archiveAudioItems(data) : directItems(data);
    return sortItems(playable(items));
  }
  /* h:mm:ss once a recording passes an hour, so the row and the player read the same. */
  function durationText(item) {
    var seconds = Math.round(Number(item && item.durationSeconds));
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    var h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), sec = seconds % 60;
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return h ? h + ':' + pad(m) + ':' + pad(sec) : m + ':' + pad(sec);
  }
  /* One row: title, where it comes from, and a play button that mounts an <audio> in place. */
  function row(item) {
    var el = document.createElement('div');
    el.className = 'tga-row';
    el.style.cssText = 'display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid rgba(255,255,255,.10)';
    var info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0';
    var t = document.createElement('div');
    t.className = 'tga-title'; t.style.fontWeight = '600'; t.style.lineHeight = '1.5'; t.textContent = item.title;
    info.appendChild(t);
    var bits = [];
    if (item.collectionTitle) bits.push(item.collectionTitle);
    var dur = durationText(item);
    if (dur) bits.push(dur);
    if (bits.length) {
      var d = document.createElement('div');
      d.className = 'tga-dur'; d.style.opacity = '.68'; d.style.fontSize = '.86em'; d.style.marginTop = '2px'; d.textContent = bits.join(' · ');
      info.appendChild(d);
    }
    var play = document.createElement('button');
    play.type = 'button'; play.className = 'tga-play';
    play.setAttribute('aria-label', 'تشغيل: ' + item.title);
    play.title = 'تشغيل داخل الموقع';
    play.textContent = '\u25B6';
    play.style.cssText = 'flex:none;width:44px;height:44px;border-radius:50%;border:0;background:#c8932a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:16px;cursor:pointer';
    play.addEventListener('click', function () { toggle(el, item, play); });
    /* RTL list: the button sits at the row's start (the right edge), next to the title. */
    el.appendChild(play); el.appendChild(info);
    return el;
  }
  /* One player at a time: starting a recording stops the one that was already playing, so two
     majalis never play over each other. */
  var active = null;
  function stopActive(except) {
    if (!active || active.audio === except) return;
    var audio = active.audio;
    try { audio.pause(); } catch (e) {}
    if (audio.parentNode) audio.parentNode.removeChild(audio);
    if (active.btn) { active.btn.textContent = '\u25B6'; active.btn.title = 'تشغيل داخل الموقع'; }
    if (active.el) active.el.style.flexWrap = '';
    active = null;
  }
  function toggle(el, item, btn) {
    var existing = el.querySelector('audio');
    if (existing) {
      if (existing.paused) {
        stopActive(existing);
        active = { el: el, audio: existing, btn: btn };
        existing.play().catch(function () {});
      } else existing.pause();
      return;
    }
    stopActive(null);
    var audio = document.createElement('audio');
    audio.controls = true; audio.preload = 'metadata'; audio.src = item.url;
    audio.setAttribute('aria-label', item.title);
    audio.style.cssText = 'width:100%;flex-basis:100%;margin-top:8px';
    audio.addEventListener('play', function () { btn.textContent = '\u275A\u275A'; });
    audio.addEventListener('pause', function () { btn.textContent = '\u25B6'; });
    audio.addEventListener('ended', function () { btn.textContent = '\u25B6'; });
    audio.addEventListener('error', function () { btn.textContent = '!'; btn.title = 'تعذّر التشغيل الآن'; });
    el.style.flexWrap = 'wrap';
    el.appendChild(audio);
    active = { el: el, audio: audio, btn: btn };
    audio.play().catch(function () {});
  }
  /* What the header may say about the number of recordings: a real count, a loading mark, or a
     dash when the count is unknown. It never shows 0 for "not loaded yet", and never keeps a
     stale 0 next to an error. */
  function countLabel(state, count) {
    if (state === 'loading') return '…';
    if (state === 'failed') return '—';
    return arDigits(count);
  }
  var AUDIO_TIMEOUT_MS = 12000;
  /* One request with a deadline: a request that never answers must end in the failure message,
     not in a list that says it is loading forever. */
  function fetchAudio() {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, AUDIO_TIMEOUT_MS) : null;
    return fetch(AUDIO_URL, { credentials: 'omit', headers: { Accept: 'application/json' }, signal: controller ? controller.signal : undefined })
      .then(function (response) {
        if (timer) clearTimeout(timer);
        if (!response.ok) throw new Error('audio index ' + response.status);
        return response.json();
      })
      .catch(function (error) {
        if (timer) clearTimeout(timer);
        throw error;
      });
  }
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
    var load = makeLazyLoader(fetchAudio, {
      start: function () { if (count) count.textContent = countLabel('loading'); list.textContent = 'جارٍ التحميل…'; },
      done: function (data) {
        var items = itemsFrom(data);
        list.textContent = '';
        if (count) count.textContent = countLabel('ready', items.length);
        if (!items.length) { list.textContent = 'لا توجد تسجيلات جاهزة داخل الموقع بعد. القائمة الحقيقية فارغة، وليست قيد التحميل.'; return false; }
        items.forEach(function (i) { list.appendChild(row(i)); });
        return true;
      },
      fail: function () {
        if (count) count.textContent = countLabel('failed');
        list.textContent = 'تعذّر تحميل القائمة الآن. افتح القسم مرة أخرى للمحاولة.';
      }
    });
    nav.addEventListener('click', load);
    /* الوصول المباشر إلى /v3/lectures يفتح العرض دون نقر على زر القائمة، فتُحمَّل القائمة مع فتح العرض أيضًا. */
    window.addEventListener('haress-v3:navigate', function (event) { if (event.detail === 'tgaudio') load(); });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { makeLazyLoader: makeLazyLoader, AUDIO_URL: AUDIO_URL, sortItems: sortItems, playable: playable, itemsFrom: itemsFrom, durationText: durationText, countLabel: countLabel, fetchAudio: fetchAudio, isPublished: function () { return PUBLISHED; } };
})();
