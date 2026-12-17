(function () {
  'use strict';
  /* مسارات التعلّم في المكتبة، وشريط المسار تحت مشغل الدرس.
     الخطوات تُبنى من نفس بيانات الموقع: أرشيف قناة الشيخ على يوتيوب وأرشيف الصوتيات.
     التقدّم على الجهاز دائمًا، ويُزامن للحساب المسجّل في صف user_data وحده (بلا جدول جديد). */
  var MODEL = window.HaressLearningPath;
  if (!MODEL) return;

  var KEY = 'ahl-athar-paths-v2';
  var LEGACY_KEY = 'ahl-athar-path-manahij-v1';
  var SLUG_PATH = /^\/v3\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\/?$/;
  var state = { paths: [], store: MODEL.emptyStore(), loaded: false };

  function storage() {
    try { return window.localStorage; } catch (error) { return null; }
  }
  function readLocal() {
    var store = storage();
    if (!store) return MODEL.emptyStore();
    var saved = MODEL.parseStore(store.getItem(KEY));
    if (!Object.keys(saved.paths).length) {
      /* نسخة المسار التجريبي القديمة: أرقام الدروس تُقرأ كما هي، فلا يضيع تقدّم أحد. */
      var legacy = MODEL.parseStore(store.getItem(LEGACY_KEY));
      if (legacy.paths.manahij) saved.paths.manahij = legacy.paths.manahij;
    }
    return saved;
  }
  function writeLocal(next) {
    state.store = next;
    var store = storage();
    if (!store) return;
    try { store.setItem(KEY, MODEL.serializeStore(next)); } catch (error) { /* تخزين ممتلئ: الصفحة تعمل بلا حفظ */ }
  }
  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function clear(node) { if (node) node.replaceChildren(); }

  function currentSlug() {
    var match = SLUG_PATH.exec(window.location.pathname);
    return match ? match[1] : '';
  }
  function pathOfStep(key) {
    for (var i = 0; i < state.paths.length; i += 1) {
      for (var j = 0; j < state.paths[i].steps.length; j += 1) {
        if (state.paths[i].steps[j].key === key) return state.paths[i];
      }
    }
    return null;
  }

  /* بطاقة الدرس كما تظهر في بقية الموقع: صورة الفيديو من يوتيوب ومدة وعلامة تشغيل. */
  function videoCard(step, path) {
    var VC = window.HaressVideoCard;
    if (VC && typeof VC.create === 'function') {
      return VC.create({
        id: step.videoId,
        title: step.title,
        label: MODEL.lessonLabel(step, path.short),
        durationSeconds: step.durationSeconds,
        href: step.href
      });
    }
    var link = make('a', 'path-fallback-card');
    link.href = step.href;
    link.appendChild(make('b', '', MODEL.lessonLabel(step, path.short)));
    link.appendChild(make('span', '', step.title));
    return link;
  }

  function audioRow(step, path, done) {
    var link = make('a', 'path-audio' + (done ? ' is-done' : ''));
    link.href = step.href;
    link.appendChild(make('span', 'path-audio-num', MODEL.toArabic(step.episode)));
    var text = make('span', 'path-audio-text');
    text.appendChild(make('b', '', step.title));
    var meta = MODEL.durationLabel(step.durationSeconds);
    text.appendChild(make('span', 'path-audio-meta', meta ? meta + (done ? ' · خلصته ✓' : '') : (done ? 'خلصته ✓' : '')));
    link.appendChild(text);
    return link;
  }

  function stepItem(step, path) {
    var done = MODEL.isDone(state.store, path.id, step);
    var item = make('li', 'path-item' + (done ? ' is-done' : ''));
    item.appendChild(step.kind === 'audio' ? audioRow(step, path, done) : videoCard(step, path));
    if (done && step.kind !== 'audio') item.appendChild(make('span', 'path-done-badge', 'خلصت ✓'));
    return item;
  }

  function pathCard(path) {
    var total = path.steps.length;
    var done = MODEL.doneCount(path.steps, state.store, path.id);
    var next = MODEL.nextStep(path.steps, state.store, path.id);
    var card = make('article', 'path-card');

    var head = make('header', 'path-head');
    head.appendChild(make('p', 'eyebrow', 'مسار · ' + MODEL.toArabic(total) + ' دروس'));
    head.appendChild(make('h3', '', path.title));
    head.appendChild(make('p', 'path-summary', path.summary));
    card.appendChild(head);

    var count = make('span', 'path-count', MODEL.progressLabel(done, total));
    var bar = make('span', 'path-bar');
    var fill = make('i');
    fill.style.width = Math.round((done / total) * 100) + '%';
    bar.appendChild(fill);
    var meter = make('div', 'path-progress');
    meter.append(count, bar);
    card.appendChild(meter);

    var cta = make('a', 'gold-action path-cta');
    cta.href = next ? next.href : path.steps[0].href;
    cta.textContent = !next ? 'راجع المسار من الأول'
      : (done === 0 ? 'ابدأ من ' + MODEL.lessonLabel(path.steps[0], path.short)
        : 'كمّل من ' + MODEL.lessonLabel(next, path.short));
    card.appendChild(cta);

    var steps = make('details', 'path-steps');
    steps.appendChild(make('summary', '', 'دروس المسار (' + MODEL.toArabic(total) + ')'));
    var list = make('ol', 'path-list');
    path.steps.forEach(function (step) { list.appendChild(stepItem(step, path)); });
    steps.appendChild(list);
    card.appendChild(steps);

    if (path.note) card.appendChild(make('p', 'path-note', path.note));
    return card;
  }

  function resumeBar() {
    var last = MODEL.resume(state.paths, state.store);
    if (!last) return null;
    var bar = make('div', 'path-resume');
    var text = make('div', 'path-resume-text');
    text.appendChild(make('span', 'path-resume-label', 'كمّل من حيث وقفت'));
    text.appendChild(make('b', '', last.step.title));
    text.appendChild(make('span', 'path-resume-path', last.path.title + ' · ' + MODEL.lessonLabel(last.step, last.path.short)));
    bar.appendChild(text);
    var go = make('a', 'outline-action path-resume-go', 'افتح الدرس');
    go.href = last.step.href;
    bar.appendChild(go);
    return bar;
  }

  function renderPaths() {
    var host = document.getElementById('pathSection');
    if (!host || !state.paths.length) return;
    clear(host);
    var head = make('header', 'paths-head');
    head.appendChild(make('p', 'eyebrow', 'من أول الكتاب إلى آخره'));
    head.appendChild(make('h3', '', 'مسارات التعلّم'));
    head.appendChild(make('p', 'path-summary', 'اختر مسارًا فتُرتَّب لك دروسه بالترتيب، ويُحفظ تقدّمك على هذا الجهاز، وكل مسار يكمل من حيث وقفت.'));
    host.appendChild(head);
    var resume = resumeBar();
    if (resume) host.appendChild(resume);
    var grid = make('div', 'paths-grid');
    state.paths.forEach(function (path) { grid.appendChild(pathCard(path)); });
    host.appendChild(grid);
    host.hidden = false;
  }

  function renderStrip() {
    var host = document.getElementById('lessonPath');
    if (!host) return;
    var slug = currentSlug();
    var path = null;
    var step = null;
    state.paths.forEach(function (entry) {
      entry.steps.forEach(function (candidate) {
        if (!path && candidate.key === slug) { path = entry; step = candidate; }
      });
    });
    if (!path || !step) { host.hidden = true; clear(host); return; }
    var done = MODEL.isDone(state.store, path.id, step);
    var next = MODEL.stepAfter(path.steps, step.key);
    clear(host);

    var main = make('div', 'lesson-path-main');
    if (next && next.kind === 'video') {
      var thumb = make('img', 'lesson-path-thumb');
      thumb.src = MODEL.thumbUrl(next.videoId);
      thumb.alt = '';
      thumb.width = 96;
      thumb.height = 54;
      thumb.loading = 'lazy';
      thumb.decoding = 'async';
      main.appendChild(thumb);
    }
    var text = make('div', 'lesson-path-text');
    var position = path.steps.map(function (entry) { return entry.key; }).indexOf(step.key) + 1;
    text.appendChild(make('span', 'lesson-path-label', path.title + ' · الخطوة ' + MODEL.toArabic(position) + ' من ' + MODEL.toArabic(path.steps.length)));
    if (next) text.appendChild(make('span', 'lesson-path-next', 'اللي بعده: ' + MODEL.lessonLabel(next, path.short)));
    main.appendChild(text);
    host.appendChild(main);

    var actions = make('div', 'lesson-path-actions');
    if (!done) {
      var finish = make('button', 'gold-action', next ? 'خلّصت الدرس، كمّل' : 'خلّصت المسار');
      finish.type = 'button';
      finish.addEventListener('click', function () {
        finish.disabled = true;
        writeLocal(MODEL.markDone(state.store, path.id, step));
        if (next) { window.location.assign(next.href); return; }
        renderStrip();
        renderPaths();
      });
      actions.appendChild(finish);
    } else if (next) {
      var onward = make('a', 'gold-action', 'الدرس التالي');
      onward.href = next.href;
      actions.appendChild(onward);
    } else {
      actions.appendChild(make('span', 'lesson-path-done', 'خلصت المسار كله ✓'));
    }
    host.appendChild(actions);
    host.hidden = false;
  }

  function render() {
    renderPaths();
    renderStrip();
  }

  function load() {
    if (state.loaded) return;
    state.loaded = true;
    state.store = readLocal();
    var urls = ['/api/youtube-archive', '/v3/archive-audio.json'];
    Promise.all(urls.map(function (url) {
      return fetch(url, { headers: { Accept: 'application/json' } })
        .then(function (response) { return response && response.ok ? response.json() : null; })
        .catch(function () { return null; });
    })).then(function (results) {
      var archive = results[0] || {};
      var audio = results[1] || {};
      state.paths = MODEL.allPaths({
        videos: Array.isArray(archive.items) ? archive.items : [],
        audio: Array.isArray(audio.items) ? audio.items : []
      });
      if (!state.paths.length) { state.loaded = false; return; }
      /* فتح درس داخل مسار يجعل هذا المسار هو «حيث وقفت». */
      var slug = currentSlug();
      if (slug) {
        var path = pathOfStep(slug);
        if (path) writeLocal(MODEL.setLast(state.store, path.id, slug));
      }
      render();
    });
  }

  /* الدرس يُفتح مباشرة في صفحته؛ المكتبة تُفتح عند اختيارها. */
  if (currentSlug()) load();
  var media = document.getElementById('media');
  if (media) {
    if (!media.hidden) load();
    else if ('MutationObserver' in window) {
      var observer = new MutationObserver(function () {
        if (!media.hidden) { observer.disconnect(); load(); }
      });
      observer.observe(media, { attributes: true, attributeFilter: ['hidden'] });
    }
  }
})();
