(function () {
  'use strict';
  var section = document.getElementById('ytSection');
  var grid = document.getElementById('ytItems');
  if (!section || !grid) return;
  var loaded = false;
  // A shelf entry has to be a real video from the channel: an 11-character YouTube id, a title,
  // and a link that carries that same id. Anything else is dropped, and with nothing left the
  // whole shelf stays hidden - no stand-in card can reach the page.
  function realVideo(item) {
    if (!item || !/^[A-Za-z0-9_-]{11}$/.test(String(item.id || ''))) return false;
    var title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) return false;
    try {
      var url = new URL(String(item.url || ''));
      var host = url.hostname.toLowerCase();
      if (!/(^|\.)youtube\.com$/.test(host) && !/(^|\.)youtu\.be$/.test(host)) return false;
      var id = url.searchParams.get('v') || url.pathname.replace(/^\/+/, '');
      return id === item.id;
    } catch (error) { return false; }
  }
  function card(item) {
    var el = document.createElement('article');
    el.className = 'yt-card';
    var stage = document.createElement('button');
    stage.type = 'button'; stage.className = 'live-stage yt-stage';
    stage.setAttribute('aria-label', 'تشغيل: ' + item.title);
    var img = document.createElement('img');
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    img.src = 'https://i.ytimg.com/vi/' + item.id + '/mqdefault.jpg';
    var play = document.createElement('span');
    play.className = 'live-play yt-play'; play.setAttribute('aria-hidden', 'true');
    stage.appendChild(img); stage.appendChild(play);
    stage.addEventListener('click', function () {
      var f = document.createElement('iframe');
      f.src = 'https://www.youtube-nocookie.com/embed/' + item.id + '?rel=0&autoplay=1';
      f.title = item.title;
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
      stage.replaceWith(f);
    });
    var title = document.createElement('a');
    title.className = 'yt-title'; title.href = item.url; title.target = '_blank'; title.rel = 'noopener noreferrer';
    title.textContent = item.title;
    var src = document.createElement('a');
    src.className = 'yt-source'; src.href = item.url; src.target = '_blank'; src.rel = 'noopener noreferrer';
    src.textContent = 'المصدر على يوتيوب ↗'; src.style.cssText = 'display:block;padding:0 10px 10px;font-size:12px';
    el.appendChild(stage); el.appendChild(title); el.appendChild(src);
    return el;
  }
  function load() {
    if (loaded) return;
    loaded = true;
    fetch('/api/youtube-videos', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var items = data && Array.isArray(data.items) ? data.items.filter(realVideo) : [];
        if (!items.length) { loaded = false; section.hidden = true; grid.textContent = ''; return; }
        grid.textContent = '';
        items.slice(0, 12).forEach(function (i) { grid.appendChild(card(i)); });
        section.hidden = false;
      })
      .catch(function () { loaded = false; });
  }
  // Fetch only when the library scene is opened; thumbnails are lazy-loaded.
  var media = document.getElementById('media');
  if (media && 'MutationObserver' in window) {
    var obs = new MutationObserver(function () { if (!media.hidden) { load(); obs.disconnect(); } });
    obs.observe(media, { attributes: true, attributeFilter: ['hidden'] });
    if (!media.hidden) load();
  } else load();
})();
