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
  /* التشغيل جوّه الموقع في نافذة الفيديو نفسها التي تستعملها بقية الصفحة؛ ولو غابت النافذة
     لأي سبب يُستبدل الزر بإطار يوتيوب مضمّن مكانه، فلا يخرج الزائر من الموقع. */
  function play(item, stage) {
    var modal = typeof window !== 'undefined' ? window.HaressVideoModal : null;
    if (modal && typeof modal.open === 'function') { modal.open({ youtubeId: item.id, title: item.title }, stage); return; }
    var f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + item.id + '?rel=0&autoplay=1';
    f.title = item.title;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
    var host = stage.closest ? stage.closest('.video-card') : null;
    if (host) host.classList.add('is-playing');
    stage.replaceWith(f);
  }
  /* عنوان قصير على سطر واحد: اسم السلسلة ورقم الحلقة عندما يكونان معروفين من بيانات الأرشيف نفسها،
     وإلا عنوان الفيديو بعد حذف توقيع الشيخ في آخره. العنوان الكامل يبقى في aria-label وفي صفحة الدرس. */
  function shortLabel(item) {
    var series = item && item.series ? state.seriesById[item.series] : null;
    var title = String((item && item.title) || '').trim();
    /* اسم السلسلة ورقم الحلقة هما أقصر تعريف للفيديو، وهما معروفان من ردّ الأرشيف نفسه. */
    if (series && series.short && item.episode) return String(series.short) + ' ' + item.episode;
    var text = title;
    /* بلا رقم حلقة: اسم السلسلة مكتوب أصلًا في شرائح التصفية فوق الرف، فلا يتكرر على البطاقة. */
    if (series && series.name && text.indexOf(series.name) === 0) {
      text = text.slice(String(series.name).length).replace(/^\s*(?:\/\/|[:：|·-])\s*/, '');
    }
    /* وبلا سلسلة: نلغي بادئة «مجلس قراءة وشرح» وتوقيع الشيخ في آخر العنوان. */
    text = text.replace(/^(?:مجلس\s+)?(?:قراءة\s+و?شرح|قراءة|شرح)\s+/, '');
    text = text.replace(/\s*[|·]\s*(?:د\.?\s*)?(?:خالد\s*الحارس|الحارس)\s*$/, '');
    return text.trim() || title;
  }
  /* بطاقة الفيديو نفسها المستعملة في «عظماء الإسلام» (app/v3/video-card.js):
     صورة 16:9 ومدة حقيقية في زاويتها وعلامة تشغيل وعنوان قصير على سطر واحد.
     عنوان البطاقة رابط لصفحة الدرس على الموقع، والزر يشغّل الفيديو داخل الصفحة. */
  function card(item) {
    var VC = typeof window !== 'undefined' ? window.HaressVideoCard : null;
    if (!VC || typeof VC.create !== 'function') return null;
    /* سلسلة معروفة ورقم حلقة = عنوان قصير على سطر واحد. غير كده العنوان طويل فياخد سطرين. */
    var series = item && item.series ? state.seriesById[item.series] : null;
    var shortKnown = Boolean(series && series.short && item.episode);
    return VC.create({
      id: item.id,
      title: item.title,
      label: shortLabel(item),
      lines: shortKnown ? 1 : 2,
      durationSeconds: item.durationSeconds,
      href: '/v3/lesson/youtube-' + item.id,
      fallbackLabel: 'يوتيوب',
      onPlay: function (stage) { play(item, stage); }
    });
  }
  // Archive browsing: series chips, a title search and "show more". Everything shown comes from
  // /api/youtube-archive (the channel's real uploads); with that route unavailable the shelf falls back
  // to the latest-videos route and then to staying hidden.
  var PAGE = 24;
  var state = { all: [], series: [], seriesById: {}, active: 'all', query: '', externalQuery: '', shown: PAGE };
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
    list.slice(0, state.shown).forEach(function (i) { var el = card(i); if (el) grid.appendChild(el); });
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
        state.seriesById = {};
        state.series.forEach(function (sr) { if (sr && sr.id) state.seriesById[sr.id] = sr; });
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
