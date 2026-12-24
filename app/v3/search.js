/* صفحة البحث الموحّد: أربعة مصادر، وكل مصدر قسم مستقل بترتيبه.
   التطبيع العربي والترتيب من محرّك المكتبة نفسه (library-search.js) حتى لا يختلف
   بحث الرأس عن بحث المكتبة في مطابقة الكلمات. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressSiteSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SOURCES = [
    { key: 'lectures', label: 'المحاضرات', path: '/api/lessons/search?limit=25&q=' },
    { key: 'books', label: 'الكتب', path: '/v3/texts/index.json' },
    { key: 'answers', label: 'الأسئلة والأجوبة', path: '/api/answered-questions' },
    { key: 'topics', label: 'المنتدى', path: '/api/forum/search?q=' }
  ];

  /* فهرسا الكتب الحقيقيان: النصوص المقروءة (/v3/texts/index.json) وكتب PDF (/books.json).
     كان قسم الكتب يقرأ /api/library، وهو مانيفست مواد المخزن (صوت وفيديو يرفعها البوت)
     لا فهرس كتب، فيرجع فارغًا في كل الأحوال ويظهر قسم الكتب صفرًا دائمًا. */
  var BOOK_INDEXES = ['/v3/texts/index.json', '/books.json'];
  /* القسم الشيعي لا يدخل البحث الموحّد: له قسمه وحقل بحثه الخاص في صفحة المكتبة. */
  var SHIA_SECTION = 'shia';

  function engine() {
    if (typeof globalThis !== 'undefined' && globalThis.HaressLibrarySearch) return globalThis.HaressLibrarySearch;
    if (typeof require === 'function') {
      try { return require('./library-search.js'); } catch (error) { return null; }
    }
    return null;
  }

  function clip(value, limit) {
    var text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
  }

  /* كل صف من كل مصدر يصير بطاقة واحدة: عنوان، سطر وصفي، ورابط صفحته. */
  function card(row) {
    return { title: clip(row.title, 160), meta: clip(row.meta, 160), snippet: clip(row.snippet, 220), href: row.href };
  }

  function lectureCard(row) {
    var id = row && (row.videoId || row.id);
    var href = row && row.url ? row.url : (row && row.videoId ? '/v3/lesson/youtube-' + row.videoId : '/v3/');
    return card({
      title: row && (row.title || row.name) || 'محاضرة',
      meta: [row && (row.sheikh || row.lecturer || row.speaker), row && (row.series || row.collectionTitle), row && (row.date || row.published)].filter(Boolean).join(' · '),
      snippet: row && (row.description || row.snippet) || '',
      href: href
    });
  }

  var KINDS = { audio: 'صوتي', video: 'مرئي', document: 'ملف', image: 'صورة' };

  /* كتب النصوص: كل كتاب في صفحة القارئ الخاص به، والقسم الشيعي مستبعد. */
  function textBookRows(index) {
    var books = index && Array.isArray(index.books) ? index.books : [];
    return books.filter(function (book) {
      return book && book.id && String(book.section || '') !== SHIA_SECTION;
    }).map(function (book) {
      return {
        id: book.id,
        title: book.title || '',
        author: book.author || '',
        categoryName: book.subject || '',
        snippet: book.scope || book.description || '',
        href: '/v3/text-reader.html?book=' + encodeURIComponent(book.id)
      };
    });
  }

  /* كتب PDF المصوّرة: صفحة العرض داخل المكتبة. */
  function pdfBookRows(list) {
    var books = Array.isArray(list) ? list : [];
    return books.filter(function (book) { return book && book.id; }).map(function (book) {
      return {
        id: book.id,
        title: book.title || '',
        author: book.author || '',
        categoryName: 'كتب PDF',
        snippet: book.scope || book.description || '',
        href: '/books-reader.html?id=' + encodeURIComponent(book.id)
      };
    });
  }

  function bookRows(texts, pdfs) {
    return textBookRows(texts).concat(pdfBookRows(pdfs));
  }

  function bookCard(row) {
    return card({
      title: row && (row.title || row.name) || 'كتاب',
      meta: [row && (row.author || row.sheikh), row && (row.categoryName || row.category), row && KINDS[row.kind]].filter(Boolean).join(' · '),
      snippet: row && (row.description || row.summary || row.snippet) || '',
      href: row && row.href ? row.href : (row && row.kind ? '/api/library/files/' + row.id : '/v3/text-reader.html?book=' + encodeURIComponent(row && row.id))
    });
  }

  function answerCard(row) {
    return card({
      title: row && (row.question || row.title) || 'سؤال',
      meta: [row && row.categoryName, row && (row.published_at || row.created_at)].filter(Boolean).join(' · '),
      snippet: row && (row.answer || row.summary) || '',
      href: '/v3/#answered'
    });
  }

  function topicCard(row) {
    return card({
      title: row && row.title || 'موضوع',
      meta: [row && row.sectionLabel, row && row.authorName, row && (row.replyCount || 0) + ' رد'].filter(Boolean).join(' · '),
      snippet: row && (row.snippet || row.body) || '',
      href: '/v3/forum#/t/' + (row && row.id)
    });
  }

  var MAPPERS = { lectures: lectureCard, books: bookCard, answers: answerCard, topics: topicCard };

  /* الصفوف كما يعيدها كل مصدر، بعد توحيد الشكل إلى مصفوفة. */
  function rowsOf(key, body) {
    if (!body) return [];
    if (key === 'lectures') return Array.isArray(body.results) ? body.results : (Array.isArray(body.items) ? body.items : []);
    if (key === 'books') {
      if (Array.isArray(body)) return pdfBookRows(body);
      if (Array.isArray(body.books)) return bookRows(body, null);
      return Array.isArray(body.items) ? body.items : [];
    }
    if (key === 'answers') return Array.isArray(body) ? body : (Array.isArray(body.items) ? body.items : []);
    return Array.isArray(body.items) ? body.items : [];
  }

  /* كثير من الكلمات تُكتب بألف لام التعريف أو بدونها («التوحيد» و«توحيد»)،
     فتُجرَّب الصيغتان وتُدمج النتيجتان: الأصلية أولًا ثم ما زاد عليها. */
  function withoutArticle(query) {
    return String(query || '').split(/\s+/).map(function (word) {
      return word.length > 3 && word.indexOf('ال') === 0 ? word.slice(2) : word;
    }).join(' ').trim();
  }

  function merge(primary, extra) {
    var seen = {};
    primary.forEach(function (hit) { seen[hit.item.href + '|' + hit.item.title] = true; });
    return primary.concat(extra.filter(function (hit) { return !seen[hit.item.href + '|' + hit.item.title]; }));
  }

  /* قسم واحد: تصفية بمحرّك المكتبة ثم ترتيبه، ثم تحويله إلى بطاقات. */
  function buildSection(key, label, rows, query) {
    var shared = engine();
    var cards = rows.map(function (row) { return MAPPERS[key](row); });
    var ranked;
    if (shared) {
      var byCard = {};
      cards.forEach(function (item) { byCard[item.href + '|' + item.title] = item; });
      var pool = cards.map(function (item) {
        return { title: item.title, description: item.snippet, person: item.meta, href: item.href, snippet: item.snippet, meta: item.meta };
      });
      var hits = shared.rank(pool, query);
      var relaxed = withoutArticle(query);
      if (relaxed && relaxed !== String(query || '').trim()) hits = merge(hits, shared.rank(pool, relaxed));
      ranked = hits.map(function (hit) { return hit.item; });
    } else {
      var needle = String(query || '').trim();
      ranked = cards.filter(function (item) {
        return !needle || (item.title + ' ' + item.meta + ' ' + item.snippet).indexOf(needle) >= 0;
      });
    }
    return { key: key, label: label, total: ranked.length, items: ranked.slice(0, 20) };
  }

  function url(key, query) {
    var source = SOURCES.filter(function (entry) { return entry.key === key; })[0];
    /* المصادر التي تُصفّى في المتصفح تُقرأ كاملة: لا تُلحق الكلمة بعنوانها. */
    return source.path.indexOf('?') >= 0 ? source.path + encodeURIComponent(query) : source.path;
  }

  function fetchJson(doFetch, address) {
    return doFetch(address, { credentials: 'omit', headers: { Accept: 'application/json' } })
      .then(function (response) { return response && response.ok ? response.json() : null; })
      .catch(function () { return null; });
  }

  function load(key, query, fetchImpl) {
    var doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) return Promise.resolve({ key: key, rows: [] });
    /* الكتب فهرسان معًا: أي ملف يفشل أو يغيب يُتجاوَز وحده فلا يسقط القسم كله. */
    if (key === 'books') {
      return Promise.all(BOOK_INDEXES.map(function (address) { return fetchJson(doFetch, address); }))
        .then(function (parts) { return { key: key, rows: bookRows(parts[0], parts[1]) }; })
        .catch(function () { return { key: key, rows: [], failed: true }; });
    }
    return fetchJson(doFetch, url(key, query))
      .then(function (body) { return { key: key, rows: rowsOf(key, body) }; })
      .catch(function () { return { key: key, rows: [], failed: true }; });
  }

  /* كل المصادر معًا، بلا أن يوقف فشل واحد بقيتها. */
  function search(query, fetchImpl) {
    var term = String(query || '').trim();
    if (term.length < 2) return Promise.resolve({ query: term, short: true, sections: [] });
    return Promise.all(SOURCES.map(function (source) { return load(source.key, term, fetchImpl); }))
      .then(function (results) {
        var sections = SOURCES.map(function (source, index) {
          var found = results.filter(function (entry) { return entry.key === source.key; })[0] || { rows: [] };
          return buildSection(source.key, source.label, found.rows, term);
        });
        return { query: term, short: false, sections: sections };
      });
  }

  return { SOURCES: SOURCES, BOOK_INDEXES: BOOK_INDEXES, search: search, buildSection: buildSection, rowsOf: rowsOf, url: url, withoutArticle: withoutArticle, bookRows: bookRows, cards: { lectureCard: lectureCard, bookCard: bookCard, answerCard: answerCard, topicCard: topicCard } };
});

/* التشغيل في الصفحة: الرابط يحمل الكلمة (‎?q=) حتى يُشارك البحث بنتيجته. */
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  (function () {
    var form = document.getElementById('searchForm');
    var input = document.getElementById('searchInput');
    var host = document.getElementById('searchResults');
    var status = document.getElementById('searchStatus');
    if (!form || !input || !host) return;
    var seq = 0;

    function say(message, isError) {
      if (!status) return;
      status.textContent = message || '';
      status.hidden = !message;
      status.classList.toggle('is-error', !!isError);
    }

    function sectionNode(section) {
      var wrap = document.createElement('section');
      wrap.className = 'search-section';
      var head = document.createElement('h2');
      head.textContent = section.label;
      var count = document.createElement('span');
      count.className = 'search-count';
      count.textContent = section.total ? section.total + ' نتيجة' : 'لا نتائج';
      head.appendChild(count);
      wrap.appendChild(head);
      if (!section.items.length) return wrap;
      var list = document.createElement('ol');
      list.className = 'search-list';
      section.items.forEach(function (item) {
        var li = document.createElement('li');
        var link = document.createElement('a');
        link.href = item.href;
        link.textContent = item.title;
        li.appendChild(link);
        if (item.meta) {
          var meta = document.createElement('p');
          meta.className = 'search-meta';
          meta.textContent = item.meta;
          li.appendChild(meta);
        }
        if (item.snippet) {
          var snippet = document.createElement('p');
          snippet.className = 'search-snippet';
          snippet.textContent = item.snippet;
          li.appendChild(snippet);
        }
        list.appendChild(li);
      });
      wrap.appendChild(list);
      return wrap;
    }

    function render(result) {
      host.replaceChildren();
      if (result.short) { say('اكتب كلمتين على الأقل للبحث.', false); return; }
      var total = result.sections.reduce(function (sum, section) { return sum + section.total; }, 0);
      if (!total) { say('لا نتائج لـ«' + result.query + '». جرّب كلمة أعم أو صيغة أخرى.', false); return; }
      say(total + ' نتيجة لـ«' + result.query + '» في ' + result.sections.filter(function (s) { return s.total; }).length + ' من المصادر.', false);
      result.sections.forEach(function (section) { host.appendChild(sectionNode(section)); });
    }

    function run(term, push) {
      var current = ++seq;
      say('جارٍ البحث…', false);
      window.HaressSiteSearch.search(term).then(function (result) {
        if (current !== seq) return;
        render(result);
        if (push !== false) {
          var next = term ? '?q=' + encodeURIComponent(term) : location.pathname;
          try { history.replaceState(null, '', next); } catch (error) {}
        }
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      run(input.value.trim());
    });

    var initial = '';
    try { initial = new URLSearchParams(location.search).get('q') || ''; } catch (error) {}
    if (initial) {
      input.value = initial;
      run(initial, false);
    }
  })();
}
