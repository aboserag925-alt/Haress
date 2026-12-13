(function () {
  'use strict';
  /* صفحة الدرس: /v3/lesson/<slug>
     الصفحة نفسها هي صفحة الموقع (يبنيها العامل من /v3/)، وهذا الملف يفتح عرض الدرس
     ويبنيه من البيانات المنشورة نفسها التي تعرضها المكتبة: الأرشيف، المكتبة، المحاضرات،
     وفيديوهات القناة. لا محتوى مكتوب هنا. */
  var MODEL = window.HaressLessonModel;
  if (!MODEL) return;
  var PATH = /^\/v3\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\/?$/;
  var match = PATH.exec(window.location.pathname);
  if (!match) return;
  var slug = match[1];
  var state = { media: [], lectures: [], videos: [], item: null, failures: 0 };

  function $(id) { return document.getElementById(id); }
  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function loadJson(url) {
    return fetch(url, { credentials: 'omit', headers: { Accept: 'application/json' } })
      .then(function (response) { if (!response || !response.ok) throw new Error('HTTP'); return response.json(); })
      .catch(function () { state.failures += 1; return null; });
  }
  function clear(node) { if (node) node.replaceChildren(); }
  function link(className, href, text) {
    var a = make('a', className, text);
    a.href = href;
    return a;
  }

  /* الشريط العلوي: من أين جاء هذا الدرس. */
  function renderCrumbs(item) {
    var host = $('lessonCrumbs');
    if (!host) return;
    clear(host);
    var list = make('ol');
    list.appendChild(make('li')).appendChild(link('', '/v3/', 'الرئيسية'));
    list.appendChild(make('li')).appendChild(link('', '/v3/library', 'المكتبة'));
    var section = MODEL.sectionOf(item);
    if (section) {
      var group = make('li');
      group.appendChild(make('span', '', section));
      list.appendChild(group);
    }
    var current = make('li');
    current.appendChild(make('span', 'is-current', item.title || 'درس'));
    list.appendChild(current);
    host.appendChild(list);
  }

  function renderPlayer(item) {
    var host = $('lessonPlayer');
    if (!host) return;
    clear(host);
    var youtubeId = MODEL.youtubeIdOf(item);
    if (youtubeId) {
      var frame = make('div', 'lesson-frame');
      var iframe = document.createElement('iframe');
      iframe.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(youtubeId) + '?rel=0';
      iframe.title = item.title || 'فيديو الدرس';
      iframe.setAttribute('loading', 'lazy');
      iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen');
      iframe.setAttribute('allowfullscreen', '');
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      frame.appendChild(iframe);
      host.appendChild(frame);
      var note = make('p', 'lesson-note');
      note.appendChild(document.createTextNode('الفيديو من قناة الشيخ على يوتيوب. '));
      note.appendChild(link('lesson-inline-link', 'https://www.youtube.com/watch?v=' + encodeURIComponent(youtubeId), 'المصدر على يوتيوب ↗'));
      host.appendChild(note);
      return;
    }
    var audioUrl = MODEL.audioUrlOf(item);
    if (audioUrl) {
      host.appendChild(buildAudio(item, audioUrl));
      return;
    }
    var empty = make('p', 'lesson-note', 'لم يُرفق تسجيل بهذا الدرس بعد. ');
    empty.appendChild(link('lesson-inline-link', '/v3/library', 'تصفّح المكتبة'));
    host.appendChild(empty);
  }

  /* المشغل نفسه المستخدم في صفوف المكتبة: زر دائري وخط تقدم رقيق. */
  var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z" fill="currentColor"/></svg>';
  function clock(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0));
    var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    var tail = (h ? String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
    return h ? h + ':' + tail : tail;
  }
  /* المشغل نفسه المستخدم في صفوف المكتبة: زر دائري وخط تقدم رقيق.
     وفشل التشغيل لا يُترك صامتًا: رسالة واحدة وزر «إعادة المحاولة» يعيد التسجيل من نفس
     الثانية التي وقف عندها الزائر، لا من أول المجلس. */
  function buildAudio(item, url) {
    var box = make('div', 'lesson-audio');
    var audio = document.createElement('audio');
    audio.className = 'lesson-audio-el';
    audio.preload = 'metadata';
    audio.playsInline = true;
    audio.setAttribute('playsinline', '');
    audio.src = url;
    var position = 0;
    var problem = null;
    var toggle = make('button', 'lesson-pp');
    toggle.type = 'button';
    toggle.innerHTML = ICON_PLAY;
    toggle.setAttribute('aria-label', 'تشغيل التسجيل');
    var seek = document.createElement('input');
    seek.type = 'range'; seek.className = 'lesson-seek';
    seek.min = '0'; seek.max = '1000'; seek.value = '0'; seek.step = '1';
    seek.setAttribute('aria-label', 'موضع التشغيل');
    var time = make('span', 'lesson-time', '0:00 / ' + (Number(item.durationSeconds) > 0 ? clock(item.durationSeconds) : '--:--'));
    box.append(audio, toggle, seek, time);
    function duration() {
      return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(item.durationSeconds) || 0;
    }
    function paint() {
      var total = duration();
      if (total > 0) {
        seek.style.setProperty('--p', Math.min(100, audio.currentTime / total * 100) + '%');
        time.textContent = clock(audio.currentTime) + ' / ' + clock(total);
      }
    }
    function label(playing) {
      toggle.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
      toggle.setAttribute('aria-label', playing ? 'إيقاف مؤقت' : 'تشغيل التسجيل');
    }
    function clearProblem() {
      if (!problem) return;
      problem.remove();
      problem = null;
    }
    /* رسالة واحدة، بلا تكرار: الخطأ قد يصل من الوسم نفسه أو من رفض التشغيل. */
    function showProblem() {
      label(false);
      paint();
      if (problem) return;
      problem = make('div', 'lesson-audio-problem');
      problem.appendChild(make('p', 'lesson-audio-problem-text', 'تعذر تشغيل التسجيل الآن. تحقق من الاتصال ثم أعد المحاولة.'));
      var retry = make('button', 'outline-action lesson-audio-retry', 'إعادة المحاولة');
      retry.type = 'button';
      retry.setAttribute('aria-label', 'إعادة محاولة تشغيل التسجيل من الموضع الذي توقفت عنده');
      retry.addEventListener('click', retryPlayback);
      problem.appendChild(retry);
      box.appendChild(problem);
    }
    function play() {
      var attempt = audio.play();
      if (attempt && attempt.then) {
        attempt.then(function () { clearProblem(); label(true); }, function () { showProblem(); });
      }
    }
    /* الإعادة تحفظ المكان: الموضع المحفوظ يُطلب قبل التشغيل، لا بعده. */
    function resumeAndPlay() {
      var resume = position;
      try { if (resume > 0) audio.currentTime = resume; } catch (error) { /* المتصفح يرفض الموضع قبل تحميل البيانات */ }
      play();
    }
    function retryPlayback() {
      clearProblem();
      if (audio.readyState >= 1) { resumeAndPlay(); return; }
      var onMeta = function () { audio.removeEventListener('loadedmetadata', onMeta); resumeAndPlay(); };
      audio.addEventListener('loadedmetadata', onMeta);
      try { audio.load(); } catch (error) { showProblem(); }
    }
    toggle.addEventListener('click', function () {
      if (audio.paused) play(); else audio.pause();
    });
    seek.addEventListener('input', function () {
      var total = duration();
      seek.style.setProperty('--p', (Number(seek.value) / 10) + '%');
      if (total > 0) { try { audio.currentTime = total * Number(seek.value) / 1000; position = audio.currentTime; } catch (error) {} }
    });
    audio.addEventListener('play', function () { label(true); });
    audio.addEventListener('pause', function () { label(false); });
    audio.addEventListener('timeupdate', function () { position = audio.currentTime; paint(); });
    audio.addEventListener('loadedmetadata', paint);
    audio.addEventListener('playing', clearProblem);
    audio.addEventListener('error', showProblem);
    audio.addEventListener('ended', function () { label(false); });
    return box;
  }

  function renderShare(item) {
    var host = $('lessonShare');
    if (!host) return;
    clear(host);
    var url = window.location.origin + '/v3/lesson/' + slug;
    var links = MODEL.shareLinks(url, item.title || '');
    var label = make('span', 'lesson-share-label', 'شارك الدرس');
    host.appendChild(label);
    var whatsapp = link('lesson-share-btn', links.whatsapp, 'واتساب');
    whatsapp.target = '_blank'; whatsapp.rel = 'noopener noreferrer';
    var telegram = link('lesson-share-btn', links.telegram, 'تيليجرام');
    telegram.target = '_blank'; telegram.rel = 'noopener noreferrer';
    var x = link('lesson-share-btn', links.x, 'X');
    x.target = '_blank'; x.rel = 'noopener noreferrer';
    var copy = make('button', 'lesson-share-btn lesson-share-copy', 'نسخ الرابط');
    copy.type = 'button';
    var note = make('span', 'lesson-share-note');
    note.setAttribute('role', 'status');
    copy.addEventListener('click', function () {
      var done = function () { note.textContent = 'تم نسخ الرابط.'; };
      var failed = function () { note.textContent = url; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done).catch(failed);
      else failed();
    });
    host.append(whatsapp, telegram, x, copy, note);
  }

  function renderNeighbors(item) {
    var host = $('lessonNav');
    if (!host) return;
    clear(host);
    var pair = MODEL.neighbors(state.media, item);
    if (pair.previous) {
      var prev = link('lesson-step', MODEL.lessonPath(pair.previous));
      prev.appendChild(make('small', '', 'المجلس السابق'));
      prev.appendChild(make('b', '', pair.previous.title || ''));
      host.appendChild(prev);
    }
    if (pair.next) {
      var next = link('lesson-step is-next', MODEL.lessonPath(pair.next));
      next.appendChild(make('small', '', 'المجلس التالي'));
      next.appendChild(make('b', '', pair.next.title || ''));
      host.appendChild(next);
    }
  }

  function addSeriesFollow(panel, slug) {
    var push = window.HaressSeriesPush;
    if (!push || !push.available()) return;
    fetch('/api/lesson/' + encodeURIComponent(slug), { headers: { Accept: 'application/json' } })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(async function (data) {
        var tag = data && data.lesson && data.lesson.seriesTag;
        if (!tag || !panel.isConnected) return;
        var button = make('button', 'outline-action');
        button.type = 'button';
        var status = make('p', 'status');
        status.setAttribute('role', 'status');
        var followed = false;
        function update() {
          button.textContent = followed ? 'إلغاء متابعة السلسلة' : 'تابع السلسلة';
          button.setAttribute('aria-pressed', String(followed));
        }
        button.disabled = true;
        update();
        panel.append(button, status);
        try { followed = await push.followed(tag); }
        catch (error) { status.textContent = 'تعذّر التحقق من المتابعة. أعد تحميل الصفحة.'; return; }
        update();
        button.disabled = false;
        button.addEventListener('click', async function () {
          button.disabled = true;
          status.textContent = '';
          try {
            if (await push.setFollowed(tag, !followed)) {
              followed = !followed;
              update();
              status.textContent = followed ? 'تمت متابعة السلسلة.' : 'أُلغيت متابعة السلسلة.';
            } else status.textContent = 'فعّل إذن التنبيهات في المتصفح لمتابعة السلسلة.';
          } catch (error) { status.textContent = 'تعذّر حفظ المتابعة. حاول مرة أخرى.'; }
          finally { button.disabled = false; }
        });
      }).catch(function () { /* The episode list stays available if notifications cannot load. */ });
  }

  function renderSeries(item) {
    var nav = $('lessonNav');
    if (!nav) return;
    var panel = $('lessonSeries');
    if (panel) panel.remove();
    var collection = item.collection || item.group;
    var current = MODEL.slugFor(item);
    var seen = new Set([current]);
    var episodes = collection ? state.media.filter(function (entry) {
      var key = MODEL.slugFor(entry);
      if (!key || seen.has(key) || (entry.collection || entry.group) !== collection) return false;
      seen.add(key);
      return true;
    }) : [];
    if (!collection) return;
    panel = make('details', 'lesson-series');
    panel.id = 'lessonSeries';
    panel.appendChild(make('summary', '', MODEL.seriesOf(item) || 'حلقات السلسلة'));
    var list = make('ol');
    panel.appendChild(list);
    nav.after(panel);
    addSeriesFollow(panel, current);
    episodes.push(item);
    var latest = MODEL.latest(episodes, 1)[0];
    episodes.sort(function (a, b) {
      return (Number(a.number) || Infinity) - (Number(b.number) || Infinity)
        || String(a.title).localeCompare(String(b.title), 'ar');
    });
    episodes.forEach(function (episode) {
      var row = make('li');
      var entry = link('', MODEL.lessonPath(episode));
      entry.textContent = episode.title;
      if (MODEL.slugFor(episode) === current) entry.setAttribute('aria-current', 'page');
      row.appendChild(entry);
      if (episode === latest) row.appendChild(make('small', 'series-latest', 'الأحدث'));
      list.appendChild(row);
    });
  }

  function renderRail(item) {
    var list = $('lessonRailList');
    if (!list) return;
    clear(list);
    var items = MODEL.latest(state.media, 6, slug);
    if (!items.length) {
      var wrap = $('lessonRail');
      if (wrap) wrap.hidden = true;
      return;
    }
    items.forEach(function (other) {
      var li = make('li');
      var a = link('lesson-rail-item', MODEL.lessonPath(other));
      a.appendChild(make('b', '', other.title || ''));
      var meta = MODEL.metaLine(other);
      if (meta) a.appendChild(make('small', '', meta));
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  function render(item) {
    state.item = item;
    var title = item.title || 'درس';
    document.title = title.indexOf(MODEL.SITE) >= 0 ? title : title + ' | ' + MODEL.SITE;
    var heading = $('lessonTitle');
    if (heading) heading.textContent = title;
    var meta = $('lessonMeta');
    if (meta) {
      var line = MODEL.metaLine(item);
      meta.textContent = line;
      meta.hidden = !line;
    }
    var description = $('lessonDesc');
    if (description) {
      var text = String(item.description || '').trim();
      description.textContent = text;
      description.hidden = !text;
    }
    renderCrumbs(item);
    renderPlayer(item);
    renderShare(item);
    renderNeighbors(item);
    renderSeries(item);
    renderRail(item);
    var loading = $('lessonStatus');
    if (loading) loading.hidden = true;
    var body = $('lessonBody');
    if (body) body.hidden = false;
  }

  function renderProblem(kind) {
    var host = $('lessonStatus');
    var body = $('lessonBody');
    if (body) body.hidden = true;
    if (!host) return;
    host.hidden = false;
    clear(host);
    if (kind === 'missing') {
      host.appendChild(make('h1', 'lesson-missing-title', 'هذا الدرس غير موجود'));
      host.appendChild(make('p', '', 'قد يكون الرابط قديمًا أو أن الدرس لم يُنشر بعد. '));
      host.appendChild(link('outline-action', '/v3/library', 'تصفّح المكتبة'));
    } else {
      host.appendChild(make('h1', 'lesson-missing-title', 'تعذر تحميل الدرس الآن'));
      host.appendChild(make('p', '', 'لم نتمكن من قراءة بيانات المكتبة. تحقق من الاتصال ثم أعد المحاولة. '));
      var retry = link('outline-action', window.location.pathname, 'إعادة المحاولة');
      host.appendChild(retry);
    }
  }

  function open() {
    document.body.classList.add('is-lesson-page');
    var scenes = document.querySelectorAll('.scene');
    for (var i = 0; i < scenes.length; i++) scenes[i].hidden = scenes[i].id !== 'lesson';
    var section = $('lesson');
    if (section) section.hidden = false;
    if (window.scrollY) window.scrollTo(0, 0);
  }
  function leave() {
    document.body.classList.remove('is-lesson-page');
  }
  // من صفحة الدرس إلى أي باب آخر: الصفحة تعود صفحة الموقع كما كانت.
  window.addEventListener('haress-v3:navigate', leave);
  window.addEventListener('popstate', function () {
    if (PATH.test(window.location.pathname)) open(); else leave();
  });

  function load() {
    open();
    Promise.all([
      loadJson('/api/library'),
      loadJson('/v3/archive-audio.json'),
      loadJson('/api/lectures'),
      loadJson('/api/youtube-archive')
    ]).then(function (results) {
      var library = results[0] && Array.isArray(results[0].items) ? results[0].items : [];
      var archive = results[1] && window.HaressLibraryMedia ? window.HaressLibraryMedia.archiveAudioItems(results[1]) : [];
      state.media = library.concat(archive);
      state.lectures = results[2] && Array.isArray(results[2].items) ? results[2].items : [];
      state.videos = results[3] && Array.isArray(results[3].items) ? MODEL.videoItems(results[3].items, results[3].series) : [];
      state.media = state.media.concat(state.videos);
      var item = MODEL.resolve(slug, state);
      if (item) { render(item); return; }
      renderProblem(state.failures >= 4 ? 'unknown' : 'missing');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load, { once: true });
  else load();
})();
