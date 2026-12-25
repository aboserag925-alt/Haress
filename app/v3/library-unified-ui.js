/* واجهة البحث الموحّد في المكتبة: خانة واحدة فوق، وشرائح «الكل / كتب / صوت / دروس» بعدد
   النتائج قبل الضغط، ونتيجة تقول نوعها وموضع المطابقة. الطبقة الذكية في library-unified.js،
   وهذا الملف يتولّى الشبكة والرسم: debounce، وإلغاء الطلب القديم، وأول ١٠ نتائج،
   وتحميل الصوت والتفريغ ونصّ الكتاب عند الطلب فقط. */
(function () {
  'use strict';

  var host = document.getElementById('unifiedSearch');
  var U = window.HaressUnifiedSearch;
  if (!host || !U) return;

  var scene = host.closest('.scene') || host.parentElement;
  var PAGE_SIZE = 10;          /* أول ١٠ نتائج في كل شريحة، والباقي بزر «عرض المزيد» */
  var GROUP_SIZE = 3;          /* نصيب كل نوع داخل «الكل» */
  var DEBOUNCE_MS = 250;
  var TRANSCRIPT_DIR = '/v3/transcripts/';

  var els = {};
  var state = {
    index: null,
    indexPromise: null,
    type: 'all',
    query: '',
    local: null,
    lessons: { status: 'idle', hits: [], total: 0, error: false },
    lessonSeq: 0,
    inside: { status: 'idle', hits: [], total: 0, index: null },
    insideSeq: 0,
    lessonAbort: null,
    timers: {},
    offsets: { book: 0, audio: 0, lesson: 0 }
  };

  function ar(value) { return U.arDigits(value); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function buildShell() {
    var box = el('div', 'usearch');
    var label = el('label', 'field usearch-field');
    label.setAttribute('for', 'unifiedSearchInput');
    label.appendChild(el('span', '', 'ابحث في المكتبة كلها'));
    var input = document.createElement('input');
    input.id = 'unifiedSearchInput';
    input.type = 'search';
    input.autocomplete = 'off';
    input.inputMode = 'search';
    input.enterKeyHint = 'search';
    input.placeholder = 'اسم كتاب، أو مجلس، أو درس، أو كلمة في الوصف';
    input.setAttribute('aria-describedby', 'unifiedSearchStatus');
    label.appendChild(input);

    var chips = el('div', 'usearch-chips');
    chips.setAttribute('role', 'tablist');
    chips.setAttribute('aria-label', 'نوع النتيجة');
    /* الأزرار بالترتيب المطلوب: الكل ثم كتب ثم صوت ثم دروس. */
    ['all', 'book', 'audio', 'lesson'].forEach(function (type) { chips.appendChild(chipButton(type, U.LABELS[type])); });

    var status = el('p', 'status usearch-status');
    status.id = 'unifiedSearchStatus';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    var results = el('div', 'usearch-results');
    results.hidden = true;

    box.append(label, chips, status, results);
    host.appendChild(box);
    els.input = input;
    els.chips = chips;
    els.status = status;
    els.results = results;

    input.addEventListener('input', function () { schedule(); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); run({ immediate: true }); }
      if (event.key === 'Escape') { input.value = ''; run({ immediate: true }); }
    });
    chips.addEventListener('click', function (event) {
      var button = event.target.closest('[data-type]');
      if (!button) return;
      var type = button.getAttribute('data-type');
      if (!type || type === state.type) return;
      state.type = type;
      state.offsets = { book: 0, audio: 0, lesson: 0 };
      paintChips();
      render();
    });
  }

  function chipButton(type, label) {
    var button = el('button', 'usearch-chip');
    button.type = 'button';
    button.setAttribute('data-type', type);
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', type === 'all' ? 'true' : 'false');
    button.append(el('span', 'usearch-chip-label', label), el('b', 'usearch-chip-count', '٠'));
    return button;
  }

  function lessonCount() {
    if (state.lessons.status === 'ok') return state.lessons.total;
    if (state.lessons.status === 'loading') return null;
    return 0;
  }

  function paintChips() {
    var counts = state.local ? state.local.counts : { all: 0, book: 0, audio: 0, lesson: 0 };
    var lessons = lessonCount();
    var values = {
      all: lessons === null ? null : counts.book + counts.audio + lessons,
      book: counts.book,
      audio: counts.audio,
      lesson: lessons
    };
    els.chips.querySelectorAll('[data-type]').forEach(function (button) {
      var type = button.getAttribute('data-type');
      var value = values[type];
      var count = button.querySelector('.usearch-chip-count');
      count.textContent = value === null ? '…' : ar(value);
      count.setAttribute('aria-label', value === null ? 'جارٍ العدّ' : ar(value) + ' نتيجة');
      button.setAttribute('aria-selected', type === state.type ? 'true' : 'false');
      button.classList.toggle('is-active', type === state.type);
    });
  }

  /* ── تحميل البيانات ─────────────────────────────────────────────────── */

  function getJson(url, signal) {
    return fetch(url, { credentials: 'omit', headers: { Accept: 'application/json' }, signal: signal })
      .then(function (response) { return response && response.ok ? response.json() : null; })
      .catch(function () { return null; });
  }

  function loadIndex() {
    if (state.indexPromise) return state.indexPromise;
    var media = window.HaressLibraryMedia;
    var audioPromise = getJson('/v3/archive-audio.json').then(function (data) {
      if (!data || !media || typeof media.archiveAudioItems !== 'function') return [];
      try { return media.archiveAudioItems(data); } catch (error) { return []; }
    });
    state.indexPromise = Promise.all([
      getJson('/v3/texts/index.json'),
      getJson('/books.json'),
      audioPromise
    ]).then(function (parts) {
      var texts = parts[0] || {};
      /* كتب القسم الشيعي لا تدخل البحث الموحّد: القسم له قسمه وحقل بحثه الخاص
         (#shiaSearch)، والفصل مطلوب صراحةً — لا خلط بين القسمين في نتيجة واحدة. */
      state.index = U.buildIndex({
        sections: texts.sections || [],
        textBooks: (texts.books || []).filter(function (book) { return String(book && book.section || '') !== 'shia'; }),
        pdfBooks: Array.isArray(parts[1]) ? parts[1] : [],
        audio: parts[2] || [],
        lessons: []
      });
      return state.index;
    });
    return state.indexPromise;
  }

  /* الدروس تُقرأ من بحث الدروس نفسه (/api/lessons/search) لأنه يعطي صفحة كل درس
     وسلسلته ومتحدثه؛ وعدّاده total هو عدد الشريحة قبل الضغط. */
  function loadLessons(query, seq) {
    if (state.lessonAbort) state.lessonAbort.abort();
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    state.lessonAbort = controller;
    state.lessons = { status: 'loading', hits: [], total: 0, error: false };
    paintChips();
    var url = '/api/lessons/search?limit=25&q=' + encodeURIComponent(query);
    return fetch(url, { credentials: 'omit', headers: { Accept: 'application/json' }, signal: controller ? controller.signal : undefined })
      .then(function (response) { return response && response.ok ? response.json() : null; })
      .then(function (data) {
        if (seq !== state.lessonSeq) return;
        var items = data && Array.isArray(data.results) ? data.results : [];
        var local = U.buildIndex({ lessons: items });
        var ranked = U.search({ book: [], audio: [], lesson: local.lesson }, query, { minQuery: false });
        state.lessons = { status: 'ok', hits: ranked.groups.lesson, total: Number(data && data.total) || ranked.groups.lesson.length, error: false };
      })
      .catch(function (error) {
        if (seq !== state.lessonSeq || (error && error.name === 'AbortError')) return;
        state.lessons = { status: 'error', hits: [], total: 0, error: true };
      })
      .then(function () {
        if (seq !== state.lessonSeq) return;
        paintChips();
        render();
      });
  }

  /* ── التشغيل ───────────────────────────────────────────────────────── */

  function schedule() {
    if (state.timers.search) clearTimeout(state.timers.search);
    state.timers.search = setTimeout(function () { run({}); }, DEBOUNCE_MS);
  }

  function run(options) {
    var opts = options || {};
    if (state.timers.search) { clearTimeout(state.timers.search); state.timers.search = null; }
    var query = String(els.input.value || '').trim();
    state.query = query;
    if (U.tokenize(query).length === 0 || U.normalize(query).length < U.MIN_QUERY) {
      state.local = null;
      state.lessons = { status: 'idle', hits: [], total: 0, error: false };
      state.inside = { status: 'idle', hits: [], total: 0, index: null };
      state.insideSeq += 1;
      state.lessonSeq += 1;
      if (state.lessonAbort) state.lessonAbort.abort();
      els.results.hidden = true;
      els.results.replaceChildren();
      scene.classList.remove('is-unified-searching');
      els.status.textContent = query ? 'اكتب حرفين على الأقل للبحث.' : '';
      paintChips();
      return;
    }
    scene.classList.add('is-unified-searching');
    els.status.textContent = state.index ? '' : 'جارٍ تحميل فهرس المكتبة…';
    var seq = state.lessonSeq + 1;
    state.lessonSeq = seq;
    loadIndex().then(function (index) {
      if (state.query !== query) return;
      state.local = U.search(index, query);
      state.offsets = { book: 0, audio: 0, lesson: 0 };
      paintChips();
      render();
      loadLessons(query, seq);
      loadInside(query);
    });
  }

  /* ── الرسم ─────────────────────────────────────────────────────────── */

  function hitsFor(type) {
    var local = state.local ? state.local.groups[type] || [] : [];
    if (type !== 'lesson') return local;
    return state.lessons.status === 'ok' ? state.lessons.hits : [];
  }

  function render() {
    if (!state.local) return;
    els.results.replaceChildren();
    pendingHighlights = [];
    var query = state.query;
    var lessons = lessonCount();
    var inside = insideHits();
    var total = lessons === null ? null : state.local.counts.book + state.local.counts.audio + lessons + inside.length;
    if (total === 0) {
      els.results.hidden = true;
      els.status.textContent = 'لا نتائج في المكتبة عن «' + query + '». جرّب كلمة من العنوان أو اسم المؤلف أو السلسلة.';
      return;
    }
    els.results.hidden = false;
    els.status.textContent = 'نتائج «' + query + '»: ' + (total === null ? '…' : ar(total));
    if (inside.length) els.results.appendChild(insideBlock(inside, query));
    if (state.type === 'all') {
      U.overview({ groups: { book: hitsFor('book'), audio: hitsFor('audio'), lesson: hitsFor('lesson') }, counts: {} }, GROUP_SIZE)
        .forEach(function (group) {
          els.results.appendChild(groupBlock(group.type, group.label, group.items, group.total, group.more));
        });
      if (state.lessons.status === 'loading') els.results.appendChild(loadingRow('دروس'));
      if (state.lessons.status === 'error') els.results.appendChild(errorRow('الدروس'));
      if (state.inside.status === 'loading') els.results.appendChild(loadingRow('نصوص الكتب'));
      if (state.inside.status === 'error') els.results.appendChild(errorRow('نصوص الكتب'));
    } else {
      var hits = hitsFor(state.type);
      var offset = state.offsets[state.type] || 0;
      var slice = U.page(hits, PAGE_SIZE, offset);
      if (!slice.total) {
        els.results.appendChild(el('p', 'status', state.lessons.status === 'loading' && state.type === 'lesson'
          ? 'جارٍ البحث في الدروس…'
          : 'لا نتائج في ' + U.LABELS[state.type] + ' عن «' + query + '».'));
      }
      slice.items.forEach(function (hit) { els.results.appendChild(hitCard(hit, query)); });
      if (slice.more) {
        var more = el('button', 'outline-action usearch-more', 'عرض ' + ar(Math.min(PAGE_SIZE, slice.more)) + ' نتيجة أخرى');
        more.type = 'button';
        more.addEventListener('click', function () {
          state.offsets[state.type] = (state.offsets[state.type] || 0) + PAGE_SIZE;
          render();
        });
        els.results.appendChild(more);
      }
      if (state.type === 'book' && state.inside.status === 'loading') els.results.appendChild(loadingRow('نصوص الكتب'));
      if (state.type === 'book' && state.inside.status === 'error') els.results.appendChild(errorRow('نصوص الكتب'));
    }
    paintHighlights();
  }

  function groupBlock(type, label, items, total, more) {
    var block = el('section', 'usearch-group');
    block.setAttribute('data-type', type);
    var head = el('div', 'usearch-group-head');
    head.append(el('h3', '', label + ' · ' + ar(total)));
    if (more > 0) {
      var all = el('button', 'outline-action usearch-group-all', 'اعرض كل ' + label + ' (' + ar(total) + ')');
      all.type = 'button';
      all.addEventListener('click', function () {
        state.type = type;
        state.offsets[type] = 0;
        paintChips();
        render();
        els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      head.appendChild(all);
    }
    block.appendChild(head);
    items.forEach(function (hit) { block.appendChild(hitCard(hit, state.query)); });
    return block;
  }

  function loadingRow(label) {
    var row = el('p', 'status usearch-loading', 'جارٍ البحث في ' + label + '…');
    row.setAttribute('aria-live', 'polite');
    return row;
  }

  function errorRow(label) {
    return el('p', 'status usearch-error', 'تعذر تحميل نتائج ' + label + ' الآن. بقية النتائج معروضة.');
  }

  function badge(doc) {
    var map = { book: 'كتاب', audio: doc.kind === 'video' ? 'فيديو' : 'صوت', lesson: 'درس' };
    return el('span', 'usearch-badge is-' + doc.type, map[doc.type] || 'نتيجة');
  }

  function metaLine(doc) {
    var bits = [];
    if (doc.type === 'book') {
      if (doc.author) bits.push(doc.author);
      if (doc.section) bits.push(doc.section);
      if (doc.pages) bits.push(ar(doc.pages) + ' صفحة');
    } else if (doc.type === 'audio') {
      if (doc.series) bits.push(doc.series);
      if (doc.number) bits.push('رقم ' + ar(doc.number) + (doc.part ? ' · جزء ' + ar(doc.part) : ''));
      if (doc.speaker) bits.push(doc.speaker);
      if (doc.duration) bits.push(durationLabel(doc.duration));
    } else {
      if (doc.series) bits.push(doc.series);
      if (doc.speaker) bits.push(doc.speaker);
      if (doc.date) bits.push(dateLabel(doc.date));
    }
    return bits.filter(Boolean).join(' · ');
  }

  function durationLabel(seconds) {
    var total = Math.round(Number(seconds) || 0);
    var hours = Math.floor(total / 3600);
    var minutes = Math.round((total % 3600) / 60);
    return hours ? ar(hours) + ' س ' + ar(minutes) + ' د' : ar(minutes) + ' د';
  }

  function dateLabel(value) {
    var stamp = Date.parse(value);
    if (!Number.isFinite(stamp)) return '';
    try { return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium' }).format(new Date(stamp)); } catch (error) { return ''; }
  }

  function highlight(segments) {
    var fragment = document.createDocumentFragment();
    (segments || []).forEach(function (part) {
      if (part.hit) fragment.appendChild(el('mark', '', part.text));
      else fragment.appendChild(document.createTextNode(part.text));
    });
    return fragment;
  }

  /* نتيجة داخل نصّ كتاب تُعرض «موقفًا»: نصٌّ حرفيّ، ثم القائل والكتاب والموضع.
     الصفحة تُعرض فقط إن حملها نصّ المصدر، وإلا «موضع في النص» (app/v3/quote-card.js). */
  function quoteView(doc, query, hit) {
    var url = '/v3/text-reader.html?book=' + encodeURIComponent(doc.bookId) + '&c=' + (Number(hit.chunk) || 1);
    var Q = typeof window !== 'undefined' ? window.HaressQuoteCard : null;
    if (Q) {
      var item = Q.fromSearchHit({
        text: hit.text, page: hit.page, chunk: hit.chunk, offset: hit.offset, url: url, excerpt: true
      }, { speaker: doc.author, book: doc.title });
      var node = Q.render(item, { segments: hit.segments });
      if (node) return node;
    }
    var fallback = el('div', 'usearch-inside-body');
    var line = el('p', 'usearch-inside-text');
    line.appendChild(highlight(hit.segments && hit.segments.length ? hit.segments : U.segments(hit.text, query)));
    var where = 'الجزء ' + ar(Number(hit.chunk) || 1) + (hit.page ? ' · ' + hit.page : ' · موضع في النص');
    var open = el('a', 'gold-action compact', 'افتح عند الموضع');
    open.href = url;
    fallback.append(line, el('p', 'usearch-where', 'موضع المطابقة: ' + where), open);
    return fallback;
  }

  function hitCard(hit, query) {
    var doc = hit.doc;
    var card = el('article', 'usearch-hit is-' + doc.type);
    var head = el('div', 'usearch-hit-head');
    head.appendChild(badge(doc));
    var title = el('h4', 'usearch-hit-title');
    title.appendChild(highlight(U.segments(doc.title, query)));
    head.appendChild(title);
    card.appendChild(head);
    var meta = metaLine(doc);
    if (meta) card.appendChild(el('p', 'usearch-hit-meta', meta));
    var where = U.describe(doc, query);
    /* المطابقة في العنوان مبرزة في العنوان نفسه، فلا يُعاد سطر المطابقة. */
    if (where.field !== 'title') {
      var match = el('p', 'usearch-hit-match');
      match.append(el('span', 'usearch-where', 'المطابقة في ' + where.label + ': '));
      match.appendChild(highlight(where.segments));
      card.appendChild(match);
    }
    card.appendChild(actions(doc, query, card));
    return card;
  }

  function actions(doc, query, card) {
    var row = el('div', 'usearch-actions');
    if (doc.type === 'book') {
      if (doc.url) {
        var open = el('a', 'gold-action compact', 'افتح الكتاب');
        open.href = doc.url;
        row.appendChild(open);
      }
      if (doc.source === 'text' && doc.chunks) {
        var find = el('button', 'outline-action compact', 'أين وردت الكلمة؟');
        find.type = 'button';
        find.addEventListener('click', function () { findInBook(doc, query, card); });
        row.appendChild(find);
      }
    } else if (doc.type === 'audio') {
      if (doc.playUrl) {
        var play = el('button', 'gold-action compact', 'شغّل الصوت');
        play.type = 'button';
        play.addEventListener('click', function () { playAudio(doc, query, card, play); });
        row.appendChild(play);
      }
      if (doc.url) {
        var details = el('a', 'outline-action compact', 'تفاصيل الأرشيف');
        details.href = doc.url; details.target = '_blank'; details.rel = 'noopener noreferrer';
        row.appendChild(details);
      }
    } else if (doc.url) {
      var lesson = el('a', 'gold-action compact', 'افتح الدرس');
      lesson.href = doc.url;
      row.appendChild(lesson);
    }
    return row;
  }

  /* ── الصوت: التشغيل من لحظة الكلمة إن وُجد تفريغ موقّت ──────────────── */

  var missingTranscripts = {};

  function transcriptUrl(doc) {
    return TRANSCRIPT_DIR + encodeURIComponent(doc.id) + '.json';
  }

  function loadTranscript(doc) {
    if (missingTranscripts[doc.id]) return Promise.resolve(null);
    return getJson(transcriptUrl(doc)).then(function (data) {
      var list = data && (Array.isArray(data.segments) ? data.segments : (Array.isArray(data) ? data : null));
      if (!list) { missingTranscripts[doc.id] = true; return null; }
      return list;
    });
  }

  function playAudio(doc, query, card, button) {
    var box = card.querySelector('.usearch-audio');
    if (!box) {
      box = el('div', 'usearch-audio');
      var audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'none';
      audio.src = doc.playUrl;
      audio.setAttribute('aria-label', 'تشغيل: ' + doc.title);
      box.appendChild(audio);
      var note = el('p', 'usearch-audio-note', '');
      box.appendChild(note);
      card.appendChild(box);
      box.dataset.note = '';
      box._note = note;
    }
    var player = box.querySelector('audio');
    var note = box._note;
    button.disabled = true;
    loadTranscript(doc).then(function (segments) {
      button.disabled = false;
      if (segments) {
        var at = U.seekSeconds(segments, query);
        if (at) {
          player.currentTime = at.seconds;
          note.textContent = 'يبدأ من ' + clockLabel(at.seconds) + ' عند «' + at.text.slice(0, 80) + '».';
        } else {
          note.textContent = 'التفريغ موجود لكن الكلمة لم تُطابق في مقاطعه؛ التشغيل من الأول.';
        }
      } else {
        note.textContent = 'لا يوجد تفريغ موقّت لهذا المجلس بعد؛ التشغيل من الأول.';
      }
      try { player.play(); } catch (error) { /* المتصفح يطلب ضغطة: الزر نفسه ضغطة */ }
    });
  }

  function clockLabel(seconds) {
    var total = Math.max(0, Math.round(Number(seconds) || 0));
    var minutes = Math.floor(total / 60);
    var rest = total % 60;
    return ar(minutes) + ':' + (rest < 10 ? '٠' : '') + ar(rest);
  }

  /* ── البحث داخل نصوص الكتب (/api/books/search) ─────────────────────── */

  /* التظليل على النصّ نفسه: نطاقات على عقد النصّ عبر CSS Custom Highlight API،
     و<mark> بديلًا في متصفحات لا تعرفه. لا صورة ولا تخمين موضع. */
  var pendingHighlights = [];

  function insideHits() {
    if (state.type !== 'all' && state.type !== 'book') return [];
    return state.inside.status === 'ok' ? state.inside.hits : [];
  }

  function loadInside(query) {
    var seq = state.insideSeq + 1;
    state.insideSeq = seq;
    state.inside = { status: 'loading', hits: [], total: 0, index: null };
    fetch('/api/books/search?limit=5&q=' + encodeURIComponent(query), {
      credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000)
    }).then(function (response) {
      if (!response || !response.ok) throw new Error('book search failed');
      return response.json();
    }).then(function (data) {
      if (seq !== state.insideSeq) return;
      if (!data || !Array.isArray(data.hits)) throw new Error('invalid book search');
      state.inside = { status: 'ok', hits: data.hits, total: Number(data.total) || data.hits.length, index: data.index || null };
    }).catch(function () {
      if (seq !== state.insideSeq) return;
      state.inside = { status: 'error', hits: [], total: 0, index: null };
    }).then(function () {
      if (seq !== state.insideSeq) return;
      render();
    });
  }

  /* مقتطف الصفحة حول المقطع: صفحة نسخة المصدر، والمقطع في وسطها، وكلمات البحث معلَّمة. */
  function excerptNode(hit) {
    var text = String(hit.pageText || hit.text || '');
    var start = Number(hit.start) || 0;
    var end = Number(hit.end) || Math.min(text.length, start + 1);
    var from = Math.max(0, start - 180);
    var to = Math.min(text.length, Math.max(end, start + 1) + 180);
    var lead = from > 0 ? '… ' : '';
    var tail = to < text.length ? ' …' : '';
    var node = document.createTextNode(lead + text.slice(from, to) + tail);
    var host = el('p', 'usearch-inside-text');
    host.appendChild(node);
    var shift = lead.length - from;
    (hit.terms || []).forEach(function (term) {
      var s = Number(term.start) + shift;
      var e = Number(term.end) + shift;
      if (!(e > 0) || s >= node.length) return;
      pendingHighlights.push({ node: node, start: Math.max(0, s), end: Math.min(node.length, e) });
    });
    return host;
  }

  function paintHighlights() {
    if (!pendingHighlights.length) return;
    if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function') {
      var ranges = [];
      pendingHighlights.forEach(function (item) {
        if (item.end <= item.start) return;
        var range = document.createRange();
        try { range.setStart(item.node, item.start); range.setEnd(item.node, item.end); } catch (error) { return; }
        ranges.push(range);
      });
      if (ranges.length) CSS.highlights.set('haress-result', new Highlight(...ranges));
      return;
    }
    /* بديل: <mark> حول المطابقة، من آخر موضع إلى أوله حتى لا تتغير المواضع. */
    pendingHighlights.slice().sort(function (a, b) { return b.start - a.start; }).forEach(function (item) {
      var node = item.node;
      if (!node || !node.parentNode) return;
      if (item.start > 0) node = node.splitText(item.start);
      var rest = node.splitText(Math.max(0, item.end - item.start));
      var mark = el('mark', '', node.nodeValue);
      node.parentNode.replaceChild(mark, node);
      void rest;
    });
  }

  function bookPageUrl(hit, query) {
    return '/book/' + encodeURIComponent(hit.book) + '/' + (hit.pageMarker || '1:1') +
      '?q=' + encodeURIComponent(query);
  }

  function absoluteUrl(path) {
    try { return new URL(path, location.origin).href; } catch (error) { return path; }
  }

  /* نصّ النسخ: المقطع حرفيًّا، ونسبته إلى مؤلف الكتاب، وصفحته، ورابط الصفحة. */
  function pageCitation(hit, link) {
    var who = hit.author ? 'قال ' + hit.author + ' في «' + hit.title + '»' : 'من «' + hit.title + '»';
    var where = hit.page ? hit.page : 'موضع في النص';
    return '«' + String(hit.text || '').trim() + '»\n' + who + ' — ' + where + '\n' + absoluteUrl(link);
  }

  function copyText(text, button, doneLabel) {
    var done = function () {
      if (!button) return;
      var original = button.textContent;
      button.textContent = doneLabel;
      setTimeout(function () { button.textContent = original; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
      return;
    }
    fallbackCopy(text, done);
  }

  function fallbackCopy(text, done) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
      done();
    } catch (error) { /* النسخ غير متاح: لا نُعلن نجاحًا */ }
  }

  function insideCard(hit, query) {
    var card = el('article', 'usearch-hit is-book usearch-inside-hit');
    var head = el('div', 'usearch-hit-head');
    head.appendChild(el('span', 'usearch-badge is-book', 'داخل النص'));
    head.appendChild(el('h4', 'usearch-hit-title', hit.title || 'كتاب'));
    card.appendChild(head);
    var where = [hit.author, hit.page ? 'صفحة ' + hit.page : 'موضع في النص', 'صفحة نسخة المصدر'].filter(Boolean).join(' · ');
    card.appendChild(el('p', 'usearch-hit-meta', where));
    card.appendChild(excerptNode(hit));
    var link = bookPageUrl(hit, query);
    var row = el('div', 'usearch-actions');
    var open = el('a', 'gold-action compact', 'افتح الصفحة');
    open.href = link;
    row.appendChild(open);
    var copy = el('button', 'outline-action compact', 'انسخ الصفحة');
    copy.type = 'button';
    copy.addEventListener('click', function () { copyText(pageCitation(hit, link), copy, 'نُسخت الصفحة'); });
    row.appendChild(copy);
    var share = el('button', 'outline-action compact', 'رابط');
    share.type = 'button';
    share.addEventListener('click', function () { copyText(absoluteUrl(link), share, 'نُسخ الرابط'); });
    row.appendChild(share);
    card.appendChild(row);
    return card;
  }

  function insideBlock(hits, query) {
    var block = el('section', 'usearch-group');
    block.setAttribute('data-type', 'inside');
    var head = el('div', 'usearch-group-head');
    head.append(el('h3', '', 'داخل الكتب · ' + ar(hits.length)));
    block.appendChild(head);
    hits.forEach(function (hit) { block.appendChild(insideCard(hit, query)); });
    var books = state.inside.index && Number(state.inside.index.books);
    if (books > 0) {
      block.appendChild(el('p', 'usearch-where', 'البحث النصّي داخل ' + ar(books) + ' كتابًا من كتب المكتبة، والصفحة بترقيم نسخة المصدر.'));
    }
    return block;
  }

  /* «أين وردت الكلمة؟» داخل كتاب واحد: نفس المسار محصورًا في الكتاب. */
  function findInBook(doc, query, card) {
    var box = card.querySelector('.usearch-inside');
    if (!box) { box = el('div', 'usearch-inside'); card.appendChild(box); }
    box.replaceChildren(el('p', 'status', 'جارٍ البحث في نصّ الكتاب…'));
    fetch('/api/books/search?limit=2&book=' + encodeURIComponent(doc.bookId) + '&q=' + encodeURIComponent(query), {
      credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000)
    }).then(function (response) {
      if (!response || !response.ok) throw new Error('book search failed');
      return response.json();
    }).then(function (data) {
      var hits = data && Array.isArray(data.hits) ? data.hits : [];
      if (!hits.length) { box.replaceChildren(el('p', 'status', 'لم أجد الكلمة داخل نص هذا الكتاب.')); return; }
      pendingHighlights = [];
      box.replaceChildren();
      hits.forEach(function (hit) { box.appendChild(insideCard(hit, query)); });
      paintHighlights();
    }).catch(function () {
      box.replaceChildren(el('p', 'status', 'تعذّر البحث داخل نصّ الكتاب الآن. جرّب تاني.'));
    });
  }

  buildShell();
  paintChips();

  /* رابط يفتح البحث مباشرة: /v3/library?q=صحيح — للفهرسة وللمشاركة. */
  try {
    var initial = new URLSearchParams(location.search).get('q');
    if (initial) {
      els.input.value = initial;
      run({ immediate: true });
    }
  } catch (error) { /* بلا URLSearchParams يبقى البحث بالكتابة */ }
})();
