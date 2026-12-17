(function () {
  'use strict';
  /* فيد الريلز: يبني البطاقات من /api/reels، يشغّل فيديو واحد في المرة،
     ويسحب بينهم باللمس أو بعجلة الماوس أو بالأسهم. المنطق النقي في reels-model.js. */
  var model = window.HaressReels;
  var feed = document.getElementById('reelsFeed');
  var countLabel = document.getElementById('reelsCount');
  var statusBox = document.getElementById('reelsStatus');
  var rail = document.getElementById('reelsRail');
  var prevBtn = document.getElementById('reelsPrev');
  var nextBtn = document.getElementById('reelsNext');
  var intro = document.getElementById('reelsIntro');
  if (!model || !feed || !countLabel || !statusBox || !rail) return;

  var PAGE_SIZE = 24;
  var state = { items: [], cards: [], index: 0, nextPageToken: '', loading: false, done: false, started: false };
  var prefetched = Object.create(null);
  var reduceMotion = false;
  try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (error) { reduceMotion = false; }

  var ICONS = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  /* عدّاد الزيارات الخاص: نفس مسار بقية صفحات /v3، بلا كوكيز وبلا انتظار ردّ. */
  function track() {
    try {
      var base = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
      var body = JSON.stringify({ kind: 'page', name: '/v3/reels.html' });
      if (navigator.sendBeacon && navigator.sendBeacon(base + '/api/track', body)) return;
      fetch(base + '/api/track', { method: 'POST', body: body, keepalive: true, credentials: 'omit' }).catch(function () {});
    } catch (error) { /* العدّاد لا يوقف الصفحة أبدًا */ }
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function showStatus(message, link) {
    statusBox.textContent = '';
    if (link && link.href) {
      statusBox.appendChild(document.createTextNode(message + ' '));
      var anchor = element('a', '', link.text || 'المكتبة');
      anchor.href = link.href;
      statusBox.appendChild(anchor);
    } else if (message) {
      statusBox.textContent = message;
    }
    statusBox.hidden = !message;
  }

  /* صورة الفيديو: ماكس ريز، ولو مش موجودة للفيديو ترجع للصورة القياسية. */
  function wireThumb(img, reel) {
    img.addEventListener('error', function () {
      if (img.getAttribute('data-fallback') === '1') return;
      img.setAttribute('data-fallback', '1');
      img.src = model.thumbFallback(reel.id);
    });
  }

  function cardFor(reel, index) {
    var card = element('section', 'reel');
    card.setAttribute('data-index', String(index));
    card.setAttribute('aria-roledescription', 'ريل');

    var stage = element('div', 'reel-stage');
    var backdrop = element('img', 'reel-backdrop');
    backdrop.alt = '';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.loading = 'lazy';
    backdrop.decoding = 'async';
    backdrop.src = reel.thumbnail;
    wireThumb(backdrop, reel);

    var frame = element('div', 'reel-frame');
    var poster = element('img', 'reel-poster');
    poster.alt = '';
    poster.setAttribute('aria-hidden', 'true');
    poster.loading = 'lazy';
    poster.decoding = 'async';
    poster.src = reel.thumbnail;
    wireThumb(poster, reel);

    var play = element('button', 'reel-play');
    play.type = 'button';
    play.setAttribute('aria-label', 'شغّل الفيديو: ' + reel.title);
    var mark = element('span', 'reel-play-mark');
    mark.innerHTML = ICONS.play;
    mark.appendChild(element('span', 'reel-play-label', 'شغّل'));
    play.appendChild(mark);
    play.addEventListener('click', function () { playReel(card, reel); });

    frame.appendChild(poster);
    frame.appendChild(play);

    var info = element('div', 'reel-info');
    var title = element('h2', 'reel-title', reel.title);
    var meta = element('p', 'reel-meta');
    var date = model.formatDate(reel.published);
    if (date) {
      var time = element('time', '', date);
      time.dateTime = reel.published;
      meta.appendChild(time);
    }
    var length = model.durationLabel(reel.durationSeconds);
    if (length) meta.appendChild(element('span', '', 'المدة ' + length));

    var actions = element('div', 'reel-actions');
    var lesson = element('a', 'reel-lesson', 'افتح الدرس كامل');
    lesson.href = reel.lesson;
    lesson.innerHTML += ICONS.arrow;
    actions.appendChild(lesson);

    info.appendChild(title);
    if (meta.childNodes.length) info.appendChild(meta);
    info.appendChild(actions);

    /* الفيديو والعنوان في عمود واحد جوه المسرح، فوق الخلفية المموّهة. */
    var stack = element('div', 'reel-stack');
    stack.appendChild(frame);
    stack.appendChild(info);
    stage.appendChild(backdrop);
    stage.appendChild(stack);
    card.appendChild(stage);
    return card;
  }

  /* المشغّل يُنشأ عند الضغط فقط: بطاقة واحدة تشتغل في المرة، وما يتفتحش مشغّل
     لكل ريل من أول ما الصفحة تحمّل. */
  function playReel(card, reel) {
    var frame = card.querySelector('.reel-frame');
    if (!frame || frame.querySelector('iframe')) return;
    var src = model.embedUrl(reel.id, true);
    if (!src) return;
    var iframe = document.createElement('iframe');
    iframe.src = src;
    iframe.title = reel.title;
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.setAttribute('loading', 'eager');
    frame.appendChild(iframe);
    card.setAttribute('data-playing', 'true');
  }

  function stopReel(card) {
    if (!card) return;
    var iframe = card.querySelector('iframe');
    if (iframe) iframe.remove();
    card.removeAttribute('data-playing');
  }

  function prefetchNext(index) {
    var next = state.items[index + 1];
    if (!next || prefetched[next.id]) return;
    prefetched[next.id] = true;
    try { var warm = new Image(); warm.src = next.thumbnail; } catch (error) { /* بلا تسخين */ }
    try {
      var link = document.createElement('link');
      link.rel = 'prefetch';
      link.as = 'document';
      link.href = next.lesson;
      document.head.appendChild(link);
    } catch (error) { /* بلا تسخين */ }
  }

  function setActive(index) {
    var total = state.items.length;
    if (!total) return;
    var next = model.clampIndex(index, total);
    if (next === state.index && state.started) return;
    stopReel(state.cards[state.index]);
    state.index = next;
    state.started = true;
    state.cards.forEach(function (card, i) {
      if (!card) return;
      if (i === next) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    });
    countLabel.textContent = model.positionLabel(next, total);
    prevBtn.disabled = next <= 0;
    nextBtn.disabled = next >= total - 1;
    prefetchNext(next);
    if (state.done && next === total - 1) {
      showStatus('وصلت لآخر الريلز.', { href: '/v3/library', text: 'المكتبة فيها كل الدروس' });
    } else {
      showStatus('');
    }
    if (model.shouldFetchMore(next, total)) load(state.nextPageToken);
  }

  function goTo(index) {
    var total = state.items.length;
    if (!total) return;
    var target = model.clampIndex(index, total);
    var card = state.cards[target];
    if (!card) return;
    var behavior = reduceMotion ? 'auto' : 'smooth';
    try { feed.scrollTo({ top: card.offsetTop, behavior: behavior }); }
    catch (error) { feed.scrollTop = card.offsetTop; }
    setActive(target);
  }

  function go(delta) { goTo(state.index + delta); }

  function render(items) {
    items.forEach(function (reel) {
      var index = state.items.length;
      state.items.push(reel);
      var card = cardFor(reel, index);
      state.cards.push(card);
      feed.appendChild(card);
      if (observer) observer.observe(card);
    });
    var last = state.cards[state.cards.length - 1];
    if (last && state.done) last.setAttribute('data-last', 'true');
  }

  function fail(reason) {
    state.loading = false;
    var message = reason === 'youtube_api_unavailable'
      ? 'الفيد بيتحمّل من قناة الشيخ على يوتيوب، ومفتاح الوصول مش متاح على السيرفر دلوقتي.'
      : reason === 'youtube_unavailable'
        ? 'تعذّر الوصول إلى يوتيوب دلوقتي. جرّب تاني بعد شوية.'
        : 'تعذّر تحميل الريلز. جرّب تاني.';
    if (state.items.length) { showStatus(message); return; }
    if (!intro) return;
    var stage = intro.querySelector('.reel-stage');
    var info = intro.querySelector('.reel-info');
    if (stage) stage.innerHTML = '';
    if (info) {
      info.innerHTML = '';
      info.appendChild(element('h2', 'reel-title', message));
      var retry = element('button', 'reel-lesson', 'إعادة المحاولة');
      retry.type = 'button';
      retry.addEventListener('click', function () { location.reload(); });
      info.appendChild(retry);
    }
  }

  function load(token) {
    if (state.loading || state.done) return;
    state.loading = true;
    showStatus('');
    var url = '/api/reels?limit=' + PAGE_SIZE + (token ? '&page=' + encodeURIComponent(token) : '');
    fetch(url, { headers: { Accept: 'application/json' }, credentials: 'omit' })
      .then(function (response) { return response.json(); })
      .then(function (json) {
        var payload = model.parsePayload(json);
        state.loading = false;
        if (!payload.ok) { fail(payload.error); return; }
        var fresh = payload.items.filter(function (reel) {
          return !state.items.some(function (known) { return known.id === reel.id; });
        });
        state.nextPageToken = payload.nextPageToken;
        state.done = !payload.nextPageToken;
        if (!fresh.length) { state.done = true; return; }
        render(fresh);
        if (intro && intro.parentNode) intro.parentNode.removeChild(intro);
        rail.hidden = state.items.length < 2;
        if (!state.started) setActive(0);
        else if (state.done && state.cards[state.cards.length - 1]) {
          state.cards[state.cards.length - 1].setAttribute('data-last', 'true');
        }
      })
      .catch(function () { fail('network'); });
  }

  /* الريل النشط هو اللي بيغطي أغلب الشاشة؛ عليه يتحدّد العدّاد والمشغّل. */
  var observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.55) return;
        var index = Number(entry.target.getAttribute('data-index'));
        if (Number.isFinite(index)) setActive(index);
      });
    }, { root: feed, threshold: [0.55, 0.9] });
  }

  /* الديسكتوب: عجلة الماوس تنقل ريل واحد بسناب، والأسهم كذلك. */
  var wheelLock = 0;
  feed.addEventListener('wheel', function (event) {
    if (event.ctrlKey) return;
    var delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (Math.abs(delta) < 10) return;
    event.preventDefault();
    var now = Date.now();
    if (now - wheelLock < 420) return;
    wheelLock = now;
    go(delta > 0 ? 1 : -1);
  }, { passive: false });

  window.addEventListener('keydown', function (event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    var tag = (event.target && event.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    var key = event.key;
    if (key === 'ArrowDown' || key === 'PageDown' || key === 'j' || key === 'J') { event.preventDefault(); go(1); }
    else if (key === 'ArrowUp' || key === 'PageUp' || key === 'k' || key === 'K') { event.preventDefault(); go(-1); }
    else if (key === 'Home') { event.preventDefault(); goTo(0); }
    else if (key === 'End') { event.preventDefault(); goTo(state.items.length - 1); }
  });

  prevBtn.addEventListener('click', function () { go(-1); });
  nextBtn.addEventListener('click', function () { go(1); });

  track();
  load('');
})();
