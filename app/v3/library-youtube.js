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
    // العنوان يقود إلى صفحة الدرس على الموقع (رابط قابل للمشاركة)؛ التشغيل داخل الصفحة كما هو،
    // ورابط المصدر على يوتيوب يبقى تحته.
    var title = document.createElement('a');
    title.className = 'yt-title'; title.href = '/v3/lesson/youtube-' + item.id;
    title.textContent = item.title;
    var src = document.createElement('a');
    src.className = 'yt-source'; src.href = item.url; src.target = '_blank'; src.rel = 'noopener noreferrer';
    src.textContent = 'المصدر على يوتيوب ↗'; src.style.cssText = 'display:block;padding:0 10px 10px;font-size:12px';
    el.appendChild(stage); el.appendChild(title); el.appendChild(src);
    return el;
  }
  // Archive browsing: series chips, a title search and "show more". Everything shown comes from
  // /api/youtube-archive (the channel's real uploads); with that route unavailable the shelf falls back
  // to the latest-videos route and then to staying hidden.
  var PAGE = 24;
  var state = { all: [], series: [], active: 'all', query: '', externalQuery: '', shown: PAGE };
  var bar = null, more = null, count = null;
  function norm(v) { return String(v || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').toLowerCase(); }
  function visible() {
    var query = state.externalQuery || state.query;
    var q = norm(query);
    var shared = window.HaressLibrarySearch;
    var seriesName = {};
    state.series.forEach(function (s) { seriesName[s.id] = s.name || ''; });
    return state.all.filter(function (i) {
      if (state.active === 'none' ? i.series : (state.active !== 'all' && i.series !== state.active)) return false;
      if (!q) return true;
      /* العنوان أو اسم السلسلة: بحث المكتبة الموحّد يطابق الاثنين بتطبيع عربي واحد. */
      if (shared) return shared.matches(i.title, query) || shared.matches(seriesName[i.series] || '', query);
      return norm(i.title).indexOf(q) !== -1;
    });
  }
  function seriesSorted(list) {
    if (state.active === 'all' || state.active === 'none') return list;
    return list.slice().sort(function (a, b) { return (b.episode || 0) - (a.episode || 0) || String(b.published).localeCompare(String(a.published)); });
  }
  function render() {
    var list = seriesSorted(visible());
    grid.textContent = '';
    list.slice(0, state.shown).forEach(function (i) { grid.appendChild(card(i)); });
    if (count) count.textContent = 'عدد الفيديوهات: ' + list.length + ' من ' + state.all.length;
    if (more) more.hidden = list.length <= state.shown;
    /* بحث المكتبة: الرف يختفي إن لم يطابق شيئًا ويعود إذا مُسح البحث. */
    var query = String(state.externalQuery || state.query || '').trim();
    if (state.all.length) section.hidden = Boolean(query) && !list.length;
    /* الرف يُحمَّل عند فتح المكتبة: بعد وصول الفيديوهات يُحدَّث سطر نتائج البحث الشامل. */
    if (state.externalQuery && window.HaressV3Runtime && typeof window.HaressV3Runtime.refreshLibrarySearch === 'function') {
      window.HaressV3Runtime.refreshLibrarySearch();
    }
  }
  /* بحث المكتبة الموحّد يمرّر استعلامه إلى الرف كله، قبل تحميله أو بعده. */
  window.HaressYoutubeApply = function (query) {
    state.externalQuery = String(query || '');
    state.shown = PAGE;
    if (state.all.length) render();
  };
  function chip(label, id) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'outline-action yt-chip'; b.textContent = label; b.dataset.series = id;
    b.setAttribute('aria-pressed', id === state.active ? 'true' : 'false');
    b.addEventListener('click', function () {
      state.active = id; state.shown = PAGE;
      Array.prototype.forEach.call(bar.querySelectorAll('.yt-chip'), function (c) { c.setAttribute('aria-pressed', c.dataset.series === id ? 'true' : 'false'); });
      render();
    });
    return b;
  }
  function buildControls() {
    if (bar) return;
    bar = document.createElement('div'); bar.className = 'yt-filters';
    var search = document.createElement('input');
    search.type = 'search'; search.className = 'yt-search'; search.setAttribute('aria-description', 'تصفية بالعنوان'); search.title = 'ابحث في عناوين الفيديوهات'; search.setAttribute('aria-label', 'ابحث في فيديوهات القناة');
    search.addEventListener('input', function () { state.query = search.value; state.externalQuery = ''; state.shown = PAGE; render(); });
    var lab = document.createElement('label'); lab.className = 'status yt-label'; lab.textContent = 'ابحث بعنوان الفيديو'; lab.appendChild(search);
    var chips = document.createElement('div'); chips.className = 'yt-chips';
    chips.appendChild(chip('الكل', 'all'));
    state.series.filter(function (s) { return s.kind !== 'debate'; }).forEach(function (s) { chips.appendChild(chip(s.name + ' (' + s.count + ')', s.id)); });
    chips.appendChild(chip('غير مصنّف', 'none'));
    count = document.createElement('p'); count.className = 'status yt-count';
    bar.appendChild(lab); bar.appendChild(chips); bar.appendChild(count);
    // Debates and refutations sit in their own block, apart from the teaching series.
    var debates = state.series.filter(function (s) { return s.kind === 'debate' && s.count > 0; });
    if (debates.length) {
      var box = document.createElement('div'); box.className = 'yt-debates';
      var head = document.createElement('h4'); head.className = 'yt-debates-heading'; head.textContent = 'المناظرات والحوارات';
      var note = document.createElement('p'); note.className = 'status yt-debates-note';
      note.textContent = 'مناظرات الشيخ وردوده على أشخاص وفرق بعينها، مجموعة هنا بدل أن تبقى غير مصنّفة.';
      var dchips = document.createElement('div'); dchips.className = 'yt-chips';
      debates.forEach(function (s) { dchips.appendChild(chip(s.name + ' (' + s.count + ')', s.id)); });
      box.appendChild(head); box.appendChild(note); box.appendChild(dchips);
      bar.appendChild(box);
    }
    section.insertBefore(bar, grid);
    more = document.createElement('button');
    more.type = 'button'; more.className = 'gold-action yt-more'; more.textContent = 'عرض المزيد'; more.hidden = true;
    more.addEventListener('click', function () { state.shown += PAGE; render(); });
    grid.insertAdjacentElement('afterend', more);
  }
  function getJson(url) {
    return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function load() {
    if (loaded) return;
    loaded = true;
    getJson('/api/youtube-archive')
      .then(function (data) { return data && data.ok && Array.isArray(data.items) && data.items.length ? data : getJson('/api/youtube-videos'); })
      .then(function (data) {
        var items = data && Array.isArray(data.items) ? data.items.filter(realVideo) : [];
        if (!items.length) { loaded = false; section.hidden = true; grid.textContent = ''; return; }
        state.all = items; state.series = data && Array.isArray(data.series) ? data.series : [];
        if (state.series.length || items.length > PAGE) buildControls();
        render();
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
