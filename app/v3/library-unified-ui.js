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
  var CHUNK_BUDGET = 10;       /* أجزاء الكتاب التي ينزّلها البحث الداخلي في الضغطة الواحدة */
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
    lessonAbort: null,
    timers: {},
    filters: {},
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

    box.append(label, buildFilters(), chips, status, results);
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
      if (state.offsets.lesson && state.local) {
        state.offsets.lesson = 0;
        loadLessons(state.query, ++state.lessonSeq);
      }
      state.offsets = { book: 0, audio: 0, lesson: 0 };
      paintChips();
      render();
    });
  }

  function buildFilters() {
    var section = el('details', 'usearch-filters');
    section.appendChild(el('summary', '', 'تصفية نتائج البحث'));
    var controls = el('div', 'usearch-filter-fields');
    [
      ['format', 'نوع المادة', [['', 'كل الأنواع'], ['audio', 'درس صوتي'], ['video', 'فيديو'], ['text', 'كتاب نصّي'], ['pdf', 'كتاب PDF']]],
      ['topic', 'الموضوع', [['', 'كل الموضوعات'], ['عقيدة عقائد توحيد', 'العقيدة'], ['حديث محدثين مسلم بخاري', 'الحديث'], ['تفسير', 'التفسير'], ['فقه', 'الفقه'], ['سير سيرة تراجم', 'السير'], ['أذكار', 'الأذكار']]],
      ['person', 'الشيخ أو المؤلف', [['', 'الجميع']]],
      ['days', 'تاريخ الإضافة', [['', 'كل التواريخ'], ['7', 'آخر سبعة أيام'], ['30', 'آخر ثلاثين يومًا']]]
    ].forEach(function (field) {
      var label = el('label', 'field', field[1]);
      var select = el('select');
      field[2].forEach(function (option) {
        var node = el('option', '', option[1]);
        node.value = option[0];
        select.appendChild(node);
      });
      if (field[0] === 'person') els.person = select;
      select.addEventListener('change', function () {
        state.filters[field[0]] = select.value;
        state.offsets = { book: 0, audio: 0, lesson: 0 };
        if (state.local) loadLessons(state.query, ++state.lessonSeq);
        paintChips();
        render();
      });
      label.appendChild(select);
      controls.appendChild(label);
    });
    section.appendChild(controls);
    els.filterNote = el('p', 'status');
    els.filterNote.textContent = 'اكتب كلمة بحث أولًا. تصفية التاريخ تشمل المواد التي لها تاريخ مسجّل.';
    section.appendChild(els.filterNote);
    return section;
  }

  function hasFilters() {
    return Object.values(state.filters).some(Boolean);
  }

  function updatePeople() {
    var names = new Set(state.lessons.people || []);
    ['book', 'audio', 'lesson'].forEach(function (type) {
      rawHits(type).forEach(function (hit) {
        var name = hit.doc.author || hit.doc.speaker;
        if (name) names.add(name);
      });
    });
    if (state.filters.person) names.add(state.filters.person);
    var options = Array.from(names).sort(function (a, b) { return a.localeCompare(b, 'ar'); });
    els.person.replaceChildren(el('option', '', 'الجميع'));
    els.person.firstChild.value = '';
    options.forEach(function (name) { els.person.appendChild(el('option', '', name)); });
    els.person.value = state.filters.person || '';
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
    var counts = { book: hitsFor('book').length, audio: hitsFor('audio').length };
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
    var people = state.lessons.people || [];
    state.lessons = { status: 'loading', hits: [], total: 0, error: false, people: people };
    paintChips();
    var params = new URLSearchParams({ q: query, limit: PAGE_SIZE, offset: state.offsets.lesson });
    Object.keys(state.filters).forEach(function (key) {
      if (state.filters[key]) params.set(key, state.filters[key]);
    });
    var url = '/api/lessons/search?' + params.toString();
    return fetch(url, { credentials: 'omit', headers: { Accept: 'application/json' }, signal: controller ? controller.signal : undefined })
      .then(function (response) { return response && response.ok ? response.json() : null; })
      .then(function (data) {
        if (seq !== state.lessonSeq) return;
        if (!data || !Array.isArray(data.results)) throw new Error('Missing lesson results');
        var local = U.buildIndex({ lessons: data.results });
        var hits = local.lesson.map(function (doc) { return { doc: doc }; });
        state.lessons = { status: 'ok', hits: hits, total: Number(data.total) || hits.length,
          error: false, people: Array.isArray(data.people) ? data.people : people };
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
      state.lessonSeq += 1;
      if (state.lessonAbort) state.lessonAbort.abort();
      els.results.hidden = true;
      els.results.replaceChildren();
      scene.classList.remove('is-unified-searching');
      els.status.textContent = query ? 'اكتب حرفين على الأقل للبحث.' : '';
      paintChips();
      updatePeople();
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
    });
  }

  /* ── الرسم ─────────────────────────────────────────────────────────── */

  function rawHits(type) {
    var local = state.local ? state.local.groups[type] || [] : [];
    if (type !== 'lesson') return local;
    return state.lessons.status === 'ok' ? state.lessons.hits : [];
  }

  function hitsFor(type) {
    var hits = rawHits(type);
    if (type === 'lesson' || !hasFilters()) return hits;
    var now = Date.now();
    return hits.filter(function (hit) { return U.matchesFilters(hit.doc, state.filters, now); });
  }

  function render() {
    if (!state.local) return;
    updatePeople();
    els.filterNote.textContent = 'تصفية التاريخ تشمل المواد التي لها تاريخ مسجّل.';
    els.results.replaceChildren();
    var query = state.query;
    var lessons = lessonCount();
    var total = lessons === null ? null : hitsFor('book').length + hitsFor('audio').length + lessons;
    els.results.classList.toggle('is-single-type', state.type !== 'all');
    if (total === 0 && state.lessons.status !== 'error') {
      els.results.hidden = true;
      els.status.textContent = hasFilters() ? 'لا نتائج تطابق الفلاتر المحددة.' :
        'لا نتائج في المكتبة عن «' + query + '». جرّب كلمة من العنوان أو اسم المؤلف أو السلسلة.';
      return;
    }
    els.results.hidden = false;
    els.status.textContent = 'نتائج «' + query + '»: ' + (total === null ? '…' : ar(total));
    if (state.type === 'all') {
      U.overview({ groups: { book: hitsFor('book'), audio: hitsFor('audio'), lesson: hitsFor('lesson') }, counts: {} }, GROUP_SIZE)
        .forEach(function (group) {
          var count = group.type === 'lesson' && lessons !== null ? lessons : group.total;
          els.results.appendChild(groupBlock(group.type, group.label, group.items, count, count - group.items.length));
        });
      if (state.lessons.status === 'loading') els.results.appendChild(loadingRow('دروس'));
      if (state.lessons.status === 'error') els.results.appendChild(errorRow('الدروس'));
    } else {
      var hits = hitsFor(state.type);
      var offset = state.offsets[state.type] || 0;
      var slice = state.type === 'lesson'
        ? { items: hits, total: lessons, more: Math.max(0, lessons - offset - hits.length) }
        : U.page(hits, PAGE_SIZE, offset);
      if (!slice.total) {
        els.results.appendChild(el('p', 'status', state.lessons.status === 'loading' && state.type === 'lesson'
          ? 'جارٍ البحث في الدروس…'
          : 'لا نتائج في ' + U.LABELS[state.type] + ' عن «' + query + '».'));
      }
      slice.items.forEach(function (hit) { els.results.appendChild(hitCard(hit, query)); });
      if (offset && state.type === 'lesson' && state.lessons.status === 'ok') {
        var back = el('button', 'outline-action usearch-more', 'النتائج السابقة');
        back.type = 'button';
        back.addEventListener('click', function () {
          state.offsets.lesson = Math.max(0, offset - PAGE_SIZE);
          loadLessons(query, ++state.lessonSeq);
          render();
        });
        els.results.appendChild(back);
      }
      if (slice.more) {
        var more = el('button', 'outline-action usearch-more', 'عرض ' + ar(Math.min(PAGE_SIZE, slice.more)) + ' نتيجة أخرى');
        more.type = 'button';
        more.addEventListener('click', function () {
          state.offsets[state.type] = (state.offsets[state.type] || 0) + PAGE_SIZE;
          if (state.type === 'lesson') loadLessons(query, ++state.lessonSeq);
          render();
        });
        els.results.appendChild(more);
      }
    }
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
        find.addEventListener('click', function () { findInside(doc, query, card, find, 1); });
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

  /* ── الكتب: البحث داخل النص عند الطلب ─────────────────────────────── */

  /* الفهرس المعكوس أولًا (/v3/texts/<id>/index.json): كلمة ← أرقام كتل، ثم نص الكتلة
     يُقرأ عند الطلب لتحديد المقطع والمقتطف. إن لم يوجد الفهرس يعود لفحص الأجزاء. */
  function shardFor(index, token) {
    var shards = Array.isArray(index && index.shards) ? index.shards : [];
    var chosen = shards[0] || null;
    for (var i = 0; i < shards.length; i += 1) {
      if (String(shards[i].from || '') && String(shards[i].from) <= token) chosen = shards[i];
      else break;
    }
    return chosen;
  }

  function findInIndex(doc, query, card, box) {
    var base = '/v3/texts/' + encodeURIComponent(doc.bookId) + '/';
    box.replaceChildren(el('p', 'status', 'جارٍ البحث في فهرس الكتاب…'));
    getJson(base + 'index.json').then(function (index) {
      if (!index || !Array.isArray(index.shards) || !index.shards.length) { doc._noIndex = true; findInside(doc, query, card, null, 1); return; }
      var tokens = U.tokenize(query);
      var wanted = [];
      tokens.forEach(function (token) {
        var shard = shardFor(index, token);
        if (shard && wanted.indexOf(shard.name) < 0) wanted.push(shard.name);
      });
      return Promise.all(wanted.map(function (name) { return getJson(base + 'tokens/' + name); })).then(function (parts) {
        var merged = {};
        parts.forEach(function (part) { if (part) Object.keys(part).forEach(function (key) { merged[key] = part[key]; }); });
        var found = U.candidateBlocks({ tokens: merged }, query);
        if (!found.blocks.length) { box.replaceChildren(el('p', 'status', 'لم أجد الكلمة داخل نص هذا الكتاب.')); return; }
        var blockId = found.blocks[0];
        return getJson(base + 'blocks/' + blockId + '.json').then(function (rows) {
          if (!Array.isArray(rows)) { box.replaceChildren(el('p', 'status', 'تعذر تحميل مقطع الكتاب.')); return; }
          var segments = rows.map(function (row) { return { c: row[0], p: row[1], o: row[2], l: row[3], t: row[4] }; });
          var hit = U.scanSegments(segments, query);
          if (!hit) { box.replaceChildren(el('p', 'status', 'لم أجد الكلمة في المقطع المرشح. جرّب كلمة أخرى.')); return; }
          var cut = U.excerpt(hit.text, query, { before: 90, after: 220 });
          var line = el('p', 'usearch-inside-text');
          line.appendChild(highlight(cut.segments.length ? cut.segments : U.segments(hit.text, query)));
          var where = 'الجزء ' + ar(hit.chunk) + (hit.page ? ' · ' + hit.page : '');
          var open = el('a', 'gold-action compact', 'افتح عند الموضع');
          open.href = '/v3/text-reader.html?book=' + encodeURIComponent(doc.bookId) + '&c=' + hit.chunk;
          box.replaceChildren(el('p', 'usearch-where', 'موضع المطابقة: ' + where), line, open);
        });
      });
    }).catch(function () {
      doc._noIndex = true;
      findInside(doc, query, card, null, 1);
    });
  }

  function findInside(doc, query, card, button, fromChunk) {
    var box = card.querySelector('.usearch-inside');
    if (!box) {
      box = el('div', 'usearch-inside');
      card.appendChild(box);
    }
    if (fromChunk === 1 && !doc._noIndex) { findInIndex(doc, query, card, box); return; }
    var chunks = Number(doc.chunks) || 0;
    var last = Math.min(chunks, fromChunk + CHUNK_BUDGET - 1);
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var stop = el('button', 'outline-action compact', 'إيقاف');
    stop.type = 'button';
    box.replaceChildren(el('p', 'status', 'جارٍ البحث داخل الكتاب: الأجزاء ' + ar(fromChunk) + '–' + ar(last) + ' من ' + ar(chunks) + '…'), stop);
    if (controller) stop.addEventListener('click', function () { controller.abort(); });

    function step(n) {
      if (n > last) {
        if (last >= chunks) { box.replaceChildren(el('p', 'status', 'لم أجد الكلمة داخل نص هذا الكتاب.')); return; }
        var rest = el('button', 'outline-action compact', 'كمّل البحث من الجزء ' + ar(last + 1));
        rest.type = 'button';
        rest.addEventListener('click', function () { findInside(doc, query, card, button, last + 1); });
        box.replaceChildren(el('p', 'status', 'لم أجد الكلمة في الأجزاء ' + ar(fromChunk) + '–' + ar(last) + '.'), rest);
        return;
      }
      getJson('/v3/texts/' + encodeURIComponent(doc.bookId) + '/' + n + '.json', controller ? controller.signal : undefined).then(function (blocks) {
        if (!blocks) { step(n + 1); return; }
        var found = U.scanBlocks(blocks, query, { chunk: n });
        if (!found) { step(n + 1); return; }
        var cut = U.excerpt(found.text, query, { before: 90, after: 220 });
        var line = el('p', 'usearch-inside-text');
        line.appendChild(highlight(cut.segments.length ? cut.segments : U.segments(found.text, query)));
        var where = 'الجزء ' + ar(n) + (found.page ? ' · ' + found.page : '');
        var open = el('a', 'gold-action compact', 'افتح عند الموضع');
        open.href = '/v3/text-reader.html?book=' + encodeURIComponent(doc.bookId) + '&c=' + n;
        box.replaceChildren(el('p', 'usearch-where', 'موضع المطابقة: ' + where), line, open);
      }).catch(function () {
        box.replaceChildren(el('p', 'status', 'تعذر تحميل أجزاء الكتاب. جرّب تاني.'));
      });
    }
    step(fromChunk);
  }

  function setupMastheadSearch() {
    var input = document.getElementById('mastheadSearch');
    var panel = document.getElementById('mastheadSuggestions');
    if (!input || !panel) return;

    var timer;
    var activeRequest;
    var form = input.form;
    form.addEventListener('focusout', function (event) {
      if (!form.contains(event.relatedTarget)) panel.hidden = true;
    });
    form.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !panel.hidden) {
        panel.hidden = true;
        input.focus();
      }
    });
    input.addEventListener('input', function () {
      clearTimeout(timer);
      if (activeRequest) activeRequest.abort();
      panel.hidden = true;
      var query = input.value.trim();
      if (query.length < 2) return;

      timer = setTimeout(function () {
        var request = new AbortController();
        activeRequest = request;
        var lessonsUrl = '/api/lessons/search?limit=5&q=' + encodeURIComponent(query);
        Promise.all([loadIndex(), getJson(lessonsUrl, request.signal)]).then(function (parts) {
          if (request.signal.aborted || input.value.trim() !== query || !form.contains(document.activeElement)) return;
          var books = U.search(parts[0], query).groups.book.slice(0, 4);
          var lessons = parts[1] && Array.isArray(parts[1].results) ? parts[1].results : [];
          var suggestions = books.map(function (hit) { return hit.doc.title; });
          lessons.forEach(function (lesson) { suggestions.push(lesson.title, lesson.series); });
          panel.replaceChildren();
          Array.from(new Set(suggestions.filter(Boolean))).slice(0, 7).forEach(function (title) {
            var option = el('button', '', title);
            option.type = 'button';
            option.addEventListener('click', function () {
              input.value = title.slice(0, input.maxLength);
              form.requestSubmit();
            });
            panel.appendChild(option);
          });
          panel.hidden = !panel.childElementCount;
        });
      }, DEBOUNCE_MS);
    });
  }

  var view = document.getElementById('libraryView');
  if (view) {
    var preference = 'haress-library-view';
    try { view.value = localStorage.getItem(preference) === 'list' ? 'list' : 'grid'; } catch (error) {}
    scene.dataset.libraryView = view.value;
    view.addEventListener('change', function () {
      scene.dataset.libraryView = view.value;
      try { localStorage.setItem(preference, view.value); } catch (error) {}
    });
  }

  buildShell();
  paintChips();
  setupMastheadSearch();

  /* رابط يفتح البحث مباشرة: /v3/library?q=صحيح — للفهرسة وللمشاركة. */
  try {
    var params = new URLSearchParams(location.search);
    var initial = params.get('search') || params.get('q');
    var mastheadInput = document.getElementById('mastheadSearch');
    if (mastheadInput && params.has('search')) mastheadInput.value = params.get('search');
    if (initial) {
      els.input.value = initial;
      run({ immediate: true });
    }
  } catch (error) { /* بلا URLSearchParams يبقى البحث بالكتابة */ }
})();
