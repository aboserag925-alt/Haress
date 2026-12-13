/* بحث المكتبة الموحّد: طبقة البحث نفسها (بلا DOM) — فهرسة الكتب والصوت والدروس،
   ترتيب على ثلاث درجات، مقتطف يبيّن موضع المطابقة، وتفريغ موقّت يحدّد ثانية التشغيل.
   تعمل في المتصفح (window.HaressUnifiedSearch) وفي اختبارات node (module.exports).
   التطبيع العربي من محرّك المكتبة الواحد (library-search.js) حتى لا يختلف تطبيعان في موقع واحد. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressUnifiedSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TYPES = ['book', 'audio', 'lesson'];
  var LABELS = { all: 'الكل', book: 'كتب', audio: 'صوت', lesson: 'دروس' };
  var MIN_QUERY = 2;

  /* وزن الحقول: العنوان أولًا، ثم السلسلة، ثم المتحدث أو المؤلف، ثم التصنيف، ثم الوصف. */
  var WEIGHTS = { title: 12, series: 8, person: 7, section: 4, description: 3 };

  var engineCache = null;
  function engine() {
    if (engineCache) return engineCache;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      try { engineCache = require('./library-search.js'); return engineCache; } catch (error) { engineCache = null; }
    }
    if (typeof globalThis !== 'undefined' && globalThis.HaressLibrarySearch) { engineCache = globalThis.HaressLibrarySearch; return engineCache; }
    return null;
  }

  /* خطة بديلة إن لم يُحمَّل المحرّك: تطبيع بسيط يزيل التشكيل والتطويل فقط. */
  function fallbackNormalize(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640\u200B-\u200F]/g, '')
      .replace(/\u0622|\u0623|\u0625|\u0671/g, '\u0627')
      .replace(/\u0649|\u0626/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function normalize(value) {
    var shared = engine();
    return shared ? shared.normalize(value) : fallbackNormalize(value);
  }

  function tokenize(value) {
    var shared = engine();
    if (shared) return shared.tokenize(value);
    var parts = normalize(value).split(' ').filter(Boolean);
    var out = [];
    parts.forEach(function (part) { if (out.indexOf(part) < 0) out.push(part); });
    return out;
  }

  function segments(text, query) {
    var shared = engine();
    if (shared) return shared.segments(text, query);
    var value = String(text === null || text === undefined ? '' : text);
    return [{ text: value, hit: false }];
  }

  function clean(value) { return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim(); }

  /* ── بناء الفهارس ───────────────────────────────────────────────────── */

  /* بطاقة كتاب نصّي (فهرس /v3/texts/index.json). */
  function textBookDoc(raw, sectionTitle) {
    if (!raw || !raw.id || !raw.title) return null;
    return {
      type: 'book',
      id: 'text:' + raw.id,
      bookId: String(raw.id),
      source: 'text',
      title: clean(raw.title),
      author: clean(raw.author),
      series: clean(sectionTitle || ''),
      section: clean(sectionTitle || ''),
      description: clean([raw.subject, raw.edition, raw.died_ah ? 'ت ' + raw.died_ah + 'هـ' : ''].filter(Boolean).join(' · ')),
      chunks: Number(raw.chunks) > 0 ? Number(raw.chunks) : 0,
      date: '',
      url: '/v3/text-reader.html?book=' + encodeURIComponent(raw.id)
    };
  }

  /* بطاقة كتاب PDF (app/books.json): لها صفحات لا أجزاء نصّية. */
  function pdfBookDoc(raw) {
    if (!raw || !raw.id || !raw.title) return null;
    return {
      type: 'book',
      id: 'pdf:' + raw.id,
      bookId: String(raw.id),
      source: 'pdf',
      title: clean(raw.title),
      author: clean(raw.author),
      series: '',
      section: 'كتب PDF',
      description: clean([raw.scope, raw.pages ? raw.pages + ' صفحة' : ''].filter(Boolean).join(' · ')),
      chunks: 0,
      pages: Number(raw.pages) > 0 ? Number(raw.pages) : 0,
      date: '',
      url: '/v3/text-reader.html?book=' + encodeURIComponent(raw.id)
    };
  }

  /* بطاقة صوت من الأرشيف (archive-audio.json بعد HaressLibraryMedia.archiveAudioItems). */
  function audioDoc(raw) {
    if (!raw || !raw.title) return null;
    var duration = Number(raw.durationSeconds) > 0 ? Number(raw.durationSeconds) : 0;
    return {
      type: 'audio',
      id: String(raw.id || ('audio:' + raw.title)),
      source: 'audio',
      title: clean(raw.title),
      author: '',
      speaker: clean(raw.sheikh),
      series: clean(raw.collectionTitle || raw.group),
      section: clean(raw.group || raw.collectionTitle),
      description: clean(raw.description),
      number: Number(raw.number) > 0 ? Number(raw.number) : 0,
      part: Number(raw.part) > 0 ? Number(raw.part) : 0,
      kind: clean(raw.kind) === 'video' ? 'video' : 'audio',
      duration: duration,
      playUrl: clean(raw.url),
      date: clean(raw.date || raw.uploadedAt),
      url: clean(raw.detailsUrl || '')
    };
  }

  /* بطاقة درس: من /api/lectures أو من نتيجة /api/lessons/search. */
  function lessonDoc(raw) {
    if (!raw || !raw.title) return null;
    return {
      type: 'lesson',
      id: String(raw.slug || raw.id || ('lesson:' + raw.title)),
      source: 'lesson',
      title: clean(raw.title),
      author: '',
      speaker: clean(raw.sheikh || raw.lecturer || raw.speaker),
      series: clean(raw.series || raw.section || ''),
      section: clean(raw.section || raw.category || ''),
      description: clean(raw.description || raw.summary || ''),
      date: clean(raw.publishedAt || raw.starts_at || raw.startsAt || raw.date || ''),
      kind: clean(raw.kind),
      url: clean(raw.url || raw.href || ''),
      playUrl: clean(raw.recording_url || raw.stream_url || '')
    };
  }

  /* أقسام لا تدخل البحث الموحّد: القسم الشيعي له قسمه وبحثه الخاص في الصفحة،
     وفصلُه عن كتب أهل السنة مطلوب صراحةً (محمد، Dec 12, 2026) — لا خلط في نتيجة واحدة. */
  var EXCLUDED_SECTIONS = ['shia'];

  function isExcluded(raw, includeExcluded) {
    if (includeExcluded) return false;
    var section = clean(raw && raw.section);
    return EXCLUDED_SECTIONS.indexOf(section) >= 0;
  }

  /* فهرس واحد من المصادر الخام. كل مصدر معطّل (فشل تحميله) يبقى فارغًا بدل أن يوقف البحث. */
  function buildIndex(sources) {
    var input = sources || {};
    var sections = {};
    (input.sections || []).forEach(function (section) { if (section && section.id) sections[section.id] = clean(section.title); });
    var books = [];
    (input.textBooks || []).forEach(function (raw) {
      if (isExcluded(raw, input.includeShia === true)) return;
      var doc = textBookDoc(raw, sections[raw && raw.section] || '');
      if (doc) books.push(doc);
    });
    (input.pdfBooks || []).forEach(function (raw) {
      var doc = pdfBookDoc(raw);
      if (doc) books.push(doc);
    });
    var audio = [];
    (input.audio || []).forEach(function (raw) {
      var doc = audioDoc(raw);
      if (doc) audio.push(doc);
    });
    var lessons = [];
    (input.lessons || []).forEach(function (raw) {
      var doc = lessonDoc(raw);
      if (doc) lessons.push(doc);
    });
    return { book: books, audio: audio, lesson: lessons };
  }

  /* ── الترتيب ───────────────────────────────────────────────────────── */

  var cache = typeof WeakMap === 'function' ? new WeakMap() : null;

  function fieldsOf(doc) {
    if (cache && cache.has(doc)) return cache.get(doc);
    var person = clean([doc.author, doc.speaker].filter(Boolean).join(' '));
    var fields = {
      title: normalize(doc.title),
      series: normalize(doc.series),
      person: normalize(person),
      section: normalize(doc.section),
      description: normalize(doc.description)
    };
    if (cache) cache.set(doc, fields);
    return fields;
  }

  /* حروف تُلصق بالكلمة في العربية فتُخفي أولها: «للكلمة» هي «ال» + «كلمة» بعد لام الجر،
     و«وبالعلم» ثلاث طبقات. المطابقة تقارن الكلمة بعد نزع هذه اللواصق من أولها فقط،
     فلا تُطابق «علم» داخل «تعلم». */
  /* نزع اللواصق بترتيب واحد ثابت: اللاصقة المركّبة أولًا (وبال/وال/بال/كال/فال/ولل/لل/ال)،
     ثم حرف واحد (و/ف/ب/ك/ل) في الكلمة الطويلة فقط، ثم «ال» إن بقيت. لا تكرار: «الكلمة»
     تصير «كلمة» ولا تُنزع منها الكاف بعد ذلك. */
  var COMPOUND = ['وبال', 'وال', 'بال', 'كال', 'فال', 'ولل', 'لل', 'ال'];
  var SINGLE = 'وفبكل';

  function stripPrefixes(word) {
    var value = String(word || '');
    for (var i = 0; i < COMPOUND.length; i += 1) {
      var prefix = COMPOUND[i];
      if (value.length > prefix.length + 1 && value.indexOf(prefix) === 0) { value = value.slice(prefix.length); break; }
    }
    if (value.length >= 5 && SINGLE.indexOf(value.charAt(0)) >= 0) value = value.slice(1);
    if (value.length > 3 && value.slice(0, 2) === '\u0627\u0644') value = value.slice(2);
    return value;
  }

  function wordHas(haystack, token) {
    if (!haystack || !token) return false;
    var target = stripPrefixes(token);
    if (!target) return false;
    var words = haystack.split(' ');
    for (var i = 0; i < words.length; i += 1) {
      var word = words[i];
      if (!word) continue;
      if (word === token || word === target) return true;
      var bare = stripPrefixes(word);
      if (bare === target || bare.indexOf(target) === 0) return true;
    }
    return false;
  }

  function containsAll(haystack, tokens) {
    if (!haystack) return false;
    for (var i = 0; i < tokens.length; i += 1) if (!wordHas(haystack, tokens[i])) return false;
    return true;
  }

  /* الدرجات: ٠ مطابقة تامة في العنوان أو المؤلف أو المتحدث، ١ مطابقة في حقول البطاقة،
     ٢ مطابقة نصّية في الوصف. الطلب: التام أولًا ثم النصي بترتيب الصلة. */
  function tierOf(doc, phrase, tokens) {
    var fields = fieldsOf(doc);
    if (fields.title && fields.title === phrase) return 0;
    if (fields.person && fields.person === phrase) return 0;
    if (fields.title && fields.title.indexOf(phrase) === 0) return 1;
    if (containsAll(fields.title, tokens) || containsAll(fields.series, tokens) ||
      containsAll(fields.person, tokens) || containsAll(fields.section, tokens)) return 1;
    if (containsAll(fields.description, tokens)) return 2;
    return -1;
  }

  function scoreOf(doc, phrase, tokens) {
    var fields = fieldsOf(doc);
    var keys = ['title', 'series', 'person', 'section', 'description'];
    var score = 0;
    for (var t = 0; t < tokens.length; t += 1) {
      var token = tokens[t];
      var best = 0;
      for (var k = 0; k < keys.length; k += 1) {
        var haystack = fields[keys[k]];
        if (!haystack) continue;
        if (!wordHas(haystack, token)) continue;
        var at = haystack.indexOf(token);
        var quality = haystack === token ? 1.6 : (at === 0 || haystack.charAt(at - 1) === ' ') ? 1.3 : 1.1;
        var value = WEIGHTS[keys[k]] * quality;
        if (value > best) best = value;
      }
      score += best;
    }
    if (fields.title.indexOf(phrase) === 0) score += 8;
    else if (fields.title.indexOf(phrase) > 0) score += 5;
    return score;
  }

  function stamp(doc) {
    return Date.parse(doc.date || '') || 0;
  }

  function compareHits(a, b) {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.score !== a.score) return b.score - a.score;
    var byDate = stamp(b.doc) - stamp(a.doc);
    if (byDate) return byDate;
    return a.index - b.index;
  }

  /* البحث في فهرس واحد: عدد لكل نوع، ومجموعة مرتّبة لكل نوع. */
  function matchesFilters(doc, filters, now) {
    var format = doc.source === 'pdf' || doc.source === 'text' ? doc.source : doc.kind;
    if (filters.format && format !== filters.format) return false;
    var person = normalize(doc.author || doc.speaker);
    if (filters.person && person !== normalize(filters.person)) return false;
    if (filters.topic) {
      var topicWords = tokenize(filters.topic);
      var itemWords = tokenize([doc.title, doc.series, doc.section].join(' '));
      if (!topicWords.some(function (word) {
        return itemWords.some(function (candidate) { return candidate.indexOf(word) >= 0; });
      })) return false;
    }
    if (filters.days) {
      var date = Date.parse(doc.date);
      if (!Number.isFinite(date) || date > now || now - date > Number(filters.days) * 86400000) return false;
    }
    return true;
  }

  function search(index, query, options) {
    var opts = options || {};
    var text = clean(query);
    var tokens = tokenize(text);
    var phrase = normalize(text);
    var counts = { all: 0, book: 0, audio: 0, lesson: 0 };
    var groups = { book: [], audio: [], lesson: [] };
    if (tokens.length === 0) return { query: text, tokens: [], counts: counts, groups: groups, empty: true };
    if (opts.minQuery !== false && phrase.length < MIN_QUERY) return { query: text, tokens: tokens, counts: counts, groups: groups, tooShort: true };
    var source = index || {};
    TYPES.forEach(function (type) {
      var list = Array.isArray(source[type]) ? source[type] : [];
      var hits = [];
      for (var i = 0; i < list.length; i += 1) {
        var doc = list[i];
        if (!doc || typeof doc !== 'object') continue;
        var tier = tierOf(doc, phrase, tokens);
        if (tier < 0) continue;
        hits.push({ doc: doc, tier: tier, score: scoreOf(doc, phrase, tokens), index: i });
      }
      hits.sort(compareHits);
      groups[type] = hits;
      counts[type] = hits.length;
      counts.all += hits.length;
    });
    return { query: text, tokens: tokens, counts: counts, groups: groups };
  }

  /* ── المقتطف وموضع المطابقة ─────────────────────────────────────────── */

  function hasAll(value, tokens) {
    var text = normalize(value);
    return Boolean(text) && containsAll(text, tokens);
  }

  /* الحقل الذي وقعت فيه المطابقة، بالترتيب نفسه الذي يراه الزائر في البطاقة. */
  function matchField(doc, tokens) {
    if (hasAll(doc.title, tokens)) return 'title';
    if (hasAll(doc.series, tokens)) return 'series';
    if (hasAll([doc.author, doc.speaker].filter(Boolean).join(' '), tokens)) return 'person';
    if (hasAll(doc.section, tokens)) return 'section';
    if (hasAll(doc.description, tokens)) return 'description';
    return '';
  }

  var FIELD_LABELS = {
    title: 'العنوان', series: 'السلسلة', person: 'المتحدث', section: 'التصنيف', description: 'الوصف'
  };

  /* مقتطف حول أول موضع للمطابقة، بحدود تقريبًا من الكلمات لا من الحروف وحدها. */
  function excerpt(text, query, options) {
    var opts = options || {};
    var value = String(text === null || text === undefined ? '' : text);
    var tokens = tokenize(query);
    if (!value || !tokens.length) return { text: '', segments: [], clipped: false };
    var parts = segments(value, query);
    var at = 0;
    var start = 0;
    for (var i = 0; i < parts.length; i += 1) {
      start += parts[i].text.length;
      if (parts[i].hit) { at = start - parts[i].text.length; break; }
    }
    if (!parts.some(function (part) { return part.hit; })) return { text: '', segments: [], clipped: false };
    var before = opts.before || 70;
    var after = opts.after || 160;
    var from = Math.max(0, at - before);
    var to = Math.min(value.length, at + after);
    if (from > 0) {
      var spaceBefore = value.indexOf(' ', from);
      if (spaceBefore > -1 && spaceBefore < at) from = spaceBefore + 1;
    }
    if (to < value.length) {
      var spaceAfter = value.lastIndexOf(' ', to);
      if (spaceAfter > at) to = spaceAfter;
    }
    var window = value.slice(from, to);
    return {
      text: (from > 0 ? '… ' : '') + window + (to < value.length ? ' …' : ''),
      segments: segments(window, query),
      clipped: from > 0 || to < value.length
    };
  }

  /* وصف المطابقة لبطاقة نتيجة: الحقل، والنص المقتطف، وموضع القراءة/التشغيل. */
  function describe(doc, query) {
    var tokens = tokenize(query);
    var field = matchField(doc, tokens) || 'title';
    var raw = field === 'person' ? clean([doc.author, doc.speaker].filter(Boolean).join(' · ')) : clean(doc[field]);
    var cut = excerpt(raw, query, field === 'description' ? { before: 90, after: 200 } : { before: 40, after: 120 });
    var label = field === 'person' ? (doc.type === 'book' ? 'المؤلف' : 'المتحدث') : FIELD_LABELS[field];
    return {
      field: field,
      label: label || 'المطابقة',
      segments: cut.segments.length ? cut.segments : segments(raw, query),
      text: cut.text || raw
    };
  }

  /* ── التفريغ الموقّت: من أي ثانية يبدأ التشغيل ─────────────────────── */

  /* التفريغ: [{ start, end, text }] أو [[start, end, text]]. يعيد أول مقطع فيه كل كلمات البحث. */
  function seekSeconds(transcript, query) {
    var tokens = tokenize(query);
    if (!Array.isArray(transcript) || !transcript.length || !tokens.length) return null;
    for (var i = 0; i < transcript.length; i += 1) {
      var entry = transcript[i];
      if (!entry) continue;
      var start = Number(Array.isArray(entry) ? entry[0] : entry.start);
      var body = String(Array.isArray(entry) ? entry[2] : entry.text || '');
      if (!Number.isFinite(start) || start < 0) continue;
      if (hasAll(body, tokens)) {
        return { seconds: start, text: body, index: i };
      }
    }
    return null;
  }

  /* ── البحث داخل نصّ كتاب (أجزاء /v3/texts/<id>/<n>.json) ────────────── */

  function arDigits(value) {
    return String(value).replace(/[0-9]/g, function (digit) { return '٠١٢٣٤٥٦٧٨٩'.charAt(Number(digit)); });
  }

  /* علامة الصفحة في نصّ القارئ: بلوك [0, "الجزء:الصفحة"]. */
  function pageLabel(marker) {
    var parts = String(marker || '').split(':');
    if (parts.length !== 2) return '';
    var volume = Number(parts[0]);
    var page = Number(parts[1]);
    if (!Number.isFinite(page) || page <= 0) return '';
    return 'ج ' + arDigits(volume) + ' / ص ' + arDigits(page);
  }

  /* أول بلوك يطابق البحث داخل أجزاء كتاب، مع موضعه (الجزء النصّي والصفحة). */
  function scanBlocks(blocks, query, context) {
    var tokens = tokenize(query);
    if (!Array.isArray(blocks) || !tokens.length) return null;
    var page = (context && context.page) || '';
    for (var i = 0; i < blocks.length; i += 1) {
      var block = blocks[i];
      if (!block) continue;
      var type = Number(Array.isArray(block) ? block[0] : block.type);
      var text = String(Array.isArray(block) ? block[1] : block.text || '');
      if (type === 0) { page = pageLabel(text) || page; continue; }
      if (!hasAll(text, tokens)) continue;
      return { index: i, page: page, text: text, chunk: context && context.chunk ? context.chunk : 0 };
    }
    return null;
  }

  /* البحث في فهرس مقاطع الكتاب (/v3/texts/<id>/search.json): يعيد أفضل مقطع، مع الجزء
     والصفحة وبداية المقطع في نص الجزء (لرابط القارئ). المقطع الأقصر الفائز أولًا عند التعادل. */
  function scanSegments(segments, query) {
    var tokens = tokenize(query);
    if (!Array.isArray(segments) || !segments.length || !tokens.length) return null;
    var best = null;
    for (var i = 0; i < segments.length; i += 1) {
      var entry = segments[i];
      if (!entry || !entry.t) continue;
      var text = String(entry.t);
      var hits = 0;
      for (var t = 0; t < tokens.length; t += 1) if (wordHas(normalize(text), tokens[t])) hits += 1;
      if (!hits) continue;
      var score = hits * 1000 - Math.min(text.length, 900);
      if (!best || score > best.score) {
        best = { score: score, chunk: Number(entry.c) || 0, page: pageLabel(String(entry.p || '')), text: text, offset: Number(entry.o) || 0 };
      }
    }
    return best;
  }

  /* ── الفهرس المعكوس: كلمة ← أرقام كتل ───────────────────────────────── */

  /* صور الكلمة: كما هي، وبعد نزع اللواصق — نفس ما يخزّنه فهرس البناء. */
  function tokenForms(token) {
    var value = normalize(token);
    if (!value) return [];
    var forms = [value];
    var core = stripPrefixes(value);
    if (core && core !== value && core.length >= 2) forms.push(core);
    return forms;
  }

  /* الكتل التي تحتمل أن تحمل كل كلمات البحث (تقاطع الصور). الكلمة الغائبة تُبلَّغ. */
  function candidateBlocks(index, query) {
    var tokens = tokenize(query);
    if (!index || !index.tokens || !tokens.length) return { blocks: [], missing: tokens };
    var missing = [];
    var blocks = null;
    tokens.forEach(function (token) {
      var lists = tokenForms(token).map(function (form) { return index.tokens[form]; })
        .filter(function (list) { return Array.isArray(list) && list.length; });
      if (!lists.length) { missing.push(token); return; }
      var union = [];
      lists.forEach(function (list) { list.forEach(function (id) { if (union.indexOf(id) < 0) union.push(id); }); });
      if (blocks === null) blocks = union;
      else blocks = blocks.filter(function (id) { return union.indexOf(id) >= 0; });
    });
    return { blocks: missing.length ? [] : (blocks || []), missing: missing };
  }

  /* مقطع من جدول الفهرس إلى شكل نتيجة البحث. */
  function segmentAt(table, blockTexts, blockId, blockSize, position) {
    var index = blockId * blockSize + position;
    var row = table && table[index];
    if (!row) return null;
    return { c: row[0], p: row[1], o: row[2], l: row[3], t: String(blockTexts[position] || '') };
  }

  /* قصّ مجموعة نتائج لصفحة واحدة، مع عدد الباقي (أول ١٠ نتائج على الموبايل). */
  function page(hits, limit, offset) {
    var list = Array.isArray(hits) ? hits : [];
    var size = Number(limit) > 0 ? Number(limit) : 10;
    var from = Number(offset) > 0 ? Number(offset) : 0;
    return { items: list.slice(from, from + size), shown: Math.min(list.length, from + size), total: list.length, more: Math.max(0, list.length - (from + size)) };
  }

  /* ترتيب مجموعات «الكل»: كتب ثم صوت ثم دروس، وبكل مجموعة أول نتائجها. */
  function overview(result, perGroup) {
    var size = Number(perGroup) > 0 ? Number(perGroup) : 3;
    return TYPES.map(function (type) {
      var hits = result.groups[type] || [];
      return { type: type, label: LABELS[type], total: hits.length, items: hits.slice(0, size), more: Math.max(0, hits.length - size) };
    }).filter(function (group) { return group.total > 0; });
  }

  return {
    matchesFilters: matchesFilters,
    TYPES: TYPES,
    LABELS: LABELS,
    MIN_QUERY: MIN_QUERY,
    FIELD_LABELS: FIELD_LABELS,
    normalize: normalize,
    tokenize: tokenize,
    stripPrefixes: stripPrefixes,
    segments: segments,
    buildIndex: buildIndex,
    search: search,
    describe: describe,
    excerpt: excerpt,
    seekSeconds: seekSeconds,
    scanBlocks: scanBlocks,
    scanSegments: scanSegments,
    tokenForms: tokenForms,
    candidateBlocks: candidateBlocks,
    segmentAt: segmentAt,
    pageLabel: pageLabel,
    page: page,
    overview: overview,
    arDigits: arDigits
  };
});
