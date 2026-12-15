(function () {
  'use strict';
  /* مسار تعلّم تجريبي في المكتبة: كارت واحد في تبويب المكتبة، وشريط خطوة تحت مشغل الدرس.
   الدروس تظهر بصورتها من يوتيوب عبر مكوّن بطاقة الفيديو نفسه المستعمل في الموقع،
   والبيانات من نفس أرشيف القناة، والتقدّم على الجهاز وحده بلا حساب. */
  var MODEL = window.HaressLearningPath;
  if (!MODEL) return;

  var KEY = 'ahl-athar-path-' + MODEL.PILOT.id + '-v1';
  var SLUG_PATH = /^\/v3\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\/?$/;
  var state = { steps: [], loaded: false };

  function storage() {
    try { return window.localStorage; } catch (error) { return null; }
  }
  function readProgress() {
    var store = storage();
    if (!store) return { done: [] };
    try { return MODEL.parseProgress(store.getItem(KEY)); } catch (error) { return { done: [] }; }
  }
  function saveProgress(progress) {
    var store = storage();
    if (!store) return false;
    try { store.setItem(KEY, MODEL.serializeProgress(progress)); return true; } catch (error) { return false; }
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
  function stepForSlug(slug) {
    for (var i = 0; i < state.steps.length; i += 1) {
      if (state.steps[i].href.indexOf('/' + slug) > -1) return state.steps[i];
    }
    return null;
  }

  /* بطاقة الدرس كما تظهر في بقية الموقع: صورة الفيديو من يوتيوب ومدة وعلامة تشغيل. */
  function lessonCard(step) {
    var VC = typeof window !== 'undefined' ? window.HaressVideoCard : null;
    if (VC && typeof VC.create === 'function') {
      return VC.create({
        id: step.videoId,
        title: step.title,
        label: MODEL.lessonLabel(step),
        durationSeconds: step.durationSeconds,
        href: step.href
      });
    }
    var link = make('a', 'path-fallback-card');
    link.href = step.href;
    link.appendChild(make('b', '', MODEL.lessonLabel(step)));
    link.appendChild(make('span', '', step.title));
    return link;
  }

  function renderCard() {
    var host = document.getElementById('pathSection');
    if (!host || !state.steps.length) return;
    var progress = readProgress();
    var next = MODEL.nextStep(state.steps, progress);
    var done = MODEL.doneCount(state.steps, progress);
    clear(host);

    var head = make('header', 'path-head');
    head.appendChild(make('p', 'eyebrow', 'مسار تجريبي'));
    head.appendChild(make('h3', '', MODEL.PILOT.title));
    head.appendChild(make('p', 'path-summary', MODEL.PILOT.summary));
    host.appendChild(head);

    var count = make('span', 'path-count', MODEL.progressLabel(state.steps, progress));
    count.setAttribute('aria-live', 'polite');
    var bar = make('span', 'path-bar');
    var fill = make('i');
    fill.style.width = Math.round((done / state.steps.length) * 100) + '%';
    bar.appendChild(fill);
    var meter = make('div', 'path-progress');
    meter.append(count, bar);
    host.appendChild(meter);

    var cta = make('a', 'gold-action path-cta');
    cta.href = next ? next.href : state.steps[0].href;
    cta.textContent = !next ? 'راجع المسار من الأول'
      : (done === 0 ? 'ابدأ الدرس الأول' : 'كمّل من الدرس ' + MODEL.toArabic(next.episode));
    host.appendChild(cta);

    var grid = make('div', 'path-grid');
    state.steps.forEach(function (step) {
      var finished = MODEL.isDone(progress, step.episode);
      var item = make('div', 'path-item' + (finished ? ' is-done' : ''));
      item.appendChild(lessonCard(step));
      if (finished) item.appendChild(make('span', 'path-done-badge', 'خلصت ✓'));
      grid.appendChild(item);
    });
    host.appendChild(grid);
    host.hidden = false;
  }

  function renderStrip() {
    var host = document.getElementById('lessonPath');
    if (!host) return;
    var step = stepForSlug(currentSlug());
    if (!step) { host.hidden = true; clear(host); return; }
    var progress = readProgress();
    var done = MODEL.isDone(progress, step.episode);
    var next = MODEL.stepAfter(state.steps, step.episode);
    clear(host);

    var main = make('div', 'lesson-path-main');
    if (next) {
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
    text.appendChild(make('span', 'lesson-path-label',
      MODEL.PILOT.title + ' · الخطوة ' + MODEL.toArabic(step.episode) + ' من ' + MODEL.toArabic(state.steps.length)));
    if (next) text.appendChild(make('span', 'lesson-path-next', 'اللي بعده: ' + MODEL.lessonLabel(next)));
    main.appendChild(text);
    host.appendChild(main);

    var actions = make('div', 'lesson-path-actions');
    if (!done) {
      var finish = make('button', 'gold-action', 'خلّصت الدرس، كمّل');
      finish.type = 'button';
      finish.addEventListener('click', function () {
        saveProgress(MODEL.markDone(readProgress(), step.episode));
        if (next) { window.location.assign(next.href); return; }
        renderStrip();
        renderCard();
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

  function load() {
    if (state.loaded) return;
    state.loaded = true;
    fetch('/api/youtube-archive', { headers: { Accept: 'application/json' } })
      .then(function (response) { return response && response.ok ? response.json() : null; })
      .then(function (data) {
        var items = data && Array.isArray(data.items) ? data.items : [];
        state.steps = MODEL.stepsOf(items, MODEL.PILOT.series);
        if (!state.steps.length) { state.loaded = false; return; }
        renderCard();
        renderStrip();
      })
      .catch(function () { state.loaded = false; });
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
