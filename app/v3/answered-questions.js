/* «الأسئلة والأجوبة»: عرض ما وافق الفريق على نشره، بلا أي بيانات عن السائل.
   القراءة من /api/answered-questions (المنشور فقط)، والتصفية بالتصنيف في المتصفح.
   يعمل في المتصفح (window.HaressAnswered) وفي اختبارات node (module.exports). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressAnswered = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* نفس التصنيفات الأربعة في src/worker/answered-questions.js وفي اللوحة. */
  var CATEGORIES = [
    { slug: 'worship', label: 'عبادات' },
    { slug: 'transactions', label: 'معاملات' },
    { slug: 'creed', label: 'عقيدة' },
    { slug: 'family', label: 'أسرة' }
  ];
  var ALL = 'all';

  function categoryLabel(slug) {
    for (var i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].slug === slug) return CATEGORIES[i].label;
    return '';
  }

  /* الأقوال: نصٌّ حرفيّ لكل قول مع قائله وكتابه وموضعه (صفحة مطبوعة أو موضع في النص).
     الشكل والقواعد في quote-card.js؛ ولو لم تُحمَّل الوحدة يبقى النصّ وحده بلا نسبة. */
  function cardModule() {
    if (typeof window !== 'undefined' && window.HaressQuoteCard) return window.HaressQuoteCard;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      try { return require('./quote-card.js'); } catch (error) { return null; }
    }
    return null;
  }

  function normalizeQuotes(value) {
    var rows = Array.isArray(value) ? value : [];
    var card = cardModule();
    if (card && typeof card.normalizeList === 'function') return card.normalizeList(rows);
    return rows.map(function (row) {
      if (!row || typeof row.text !== 'string' || !row.text.trim()) return null;
      return {
        text: row.text.trim(),
        speaker: typeof row.speaker === 'string' ? row.speaker.trim() : '',
        book: typeof row.book === 'string' ? row.book.trim() : '',
        position: { kind: 'text', label: 'موضع في النص', detail: '', note: '' },
        url: '',
        draft: true,
        missing: ['position']
      };
    }).filter(Boolean);
  }

  /* كل صف يُقرأ بالحقول الأربعة المعروفة فقط؛ أي حقل زائد في الاستجابة لا يصل إلى الصفحة. */
  function normalizeItems(payload) {
    var rows = payload && Array.isArray(payload.items) ? payload.items : [];
    var out = [];
    rows.forEach(function (row) {
      if (!row || typeof row.question !== 'string' || typeof row.answer !== 'string') return;
      var question = row.question.trim();
      var answer = row.answer.trim();
      if (!question || !answer) return;
      out.push({
        id: typeof row.id === 'string' ? row.id : '',
        question: question,
        answer: answer,
        category: categoryLabel(row.category) ? row.category : '',
        publishedAt: typeof row.publishedAt === 'string' ? row.publishedAt : '',
        quotes: normalizeQuotes(row.quotes)
      });
    });
    return out;
  }

  function filterByCategory(items, category) {
    var list = Array.isArray(items) ? items : [];
    if (!category || category === ALL) return list.slice();
    return list.filter(function (item) { return item.category === category; });
  }

  function countByCategory(items) {
    var counts = { all: 0 };
    CATEGORIES.forEach(function (entry) { counts[entry.slug] = 0; });
    (Array.isArray(items) ? items : []).forEach(function (item) {
      counts.all += 1;
      if (item && item.category && Object.prototype.hasOwnProperty.call(counts, item.category)) counts[item.category] += 1;
    });
    return counts;
  }

  /* تاريخ النشر بالعربية، أو فراغ بدل تاريخ غير صالح. */
  function formatDate(value) {
    if (!value) return '';
    var date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    try {
      return date.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (error) {
      return '';
    }
  }

  function apiBase() {
    return String((typeof window !== 'undefined' && window.AHL_API_BASE_URL) || '').replace(/\/+$/, '');
  }

  var state = { items: [], loaded: false, loading: false, category: ALL };

  function buildFilters(host) {
    if (!host) return;
    var counts = countByCategory(state.items);
    var wanted = [{ slug: ALL, label: 'الكل' }].concat(CATEGORIES);
    var signature = wanted.map(function (entry) { return entry.slug + ':' + (counts[entry.slug] || 0); }).join('|');
    if (host.getAttribute('data-signature') === signature) {
      Array.prototype.forEach.call(host.querySelectorAll('.media-filter'), function (button) {
        var on = button.getAttribute('data-category') === state.category;
        button.classList.toggle('on', on);
        button.setAttribute('aria-pressed', String(on));
      });
      return;
    }
    host.setAttribute('data-signature', signature);
    host.replaceChildren();
    wanted.forEach(function (entry) {
      var count = counts[entry.slug] || 0;
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'media-filter' + (entry.slug === state.category ? ' on' : '');
      button.setAttribute('data-category', entry.slug);
      button.setAttribute('aria-pressed', String(entry.slug === state.category));
      button.textContent = entry.label + (count ? ' (' + count + ')' : '');
      button.addEventListener('click', function () {
        state.category = entry.slug;
        buildFilters(host);
        paint();
      });
      host.appendChild(button);
    });
  }

  /* جواب منشور: سؤال ← أقوال بمصادرها. جواب بلا أقوال منسوبة يظهر جوابًا للفريق
     بنصّه، مع تنبيه أنه لا يُنسب إلى عالِم حتى تُرفق أقواله بمواضعها. */
  function quotesBlock(item) {
    var wrap = document.createElement('div');
    var quotes = Array.isArray(item.quotes) ? item.quotes : [];
    var card = cardModule();
    if (quotes.length) {
      var list = document.createElement('div');
      list.className = 'quote-list';
      quotes.forEach(function (quote) {
        var node = card && typeof card.render === 'function' ? card.render(quote) : null;
        if (node) { list.appendChild(node); return; }
        var line = document.createElement('p');
        line.className = 'usearch-inside-text';
        line.textContent = quote.text;
        list.appendChild(line);
      });
      var note = document.createElement('p');
      note.className = 'quote-answer-note';
      note.textContent = 'الجواب مجموع من الأقوال أعلاه، وكل قول منسوب إلى قائله ومصدره.';
      wrap.append(list, note);
      return wrap;
    }
    var answer = document.createElement('p');
    answer.className = 'question-draft';
    answer.textContent = item.answer;
    var noSource = document.createElement('p');
    noSource.className = 'quote-answer-note';
    noSource.textContent = 'جواب الفريق بلا نصوص منسوبة بعد؛ لا يُنسب إلى عالِم حتى تُرفق أقواله بمواضعها.';
    wrap.append(answer, noSource);
    return wrap;
  }

  function paint() {
    var host = document.getElementById('answeredItems');
    var statusEl = document.getElementById('answeredStatus');
    if (!host || !statusEl) return;
    var visible = filterByCategory(state.items, state.category);
    host.replaceChildren();
    statusEl.classList.remove('error');
    if (!visible.length) {
      statusEl.textContent = state.items.length
        ? 'لا توجد أسئلة وأجوبة في هذا التصنيف بعد.'
        : 'لا توجد أسئلة وأجوبة منشورة بعد. كل جواب يُنشر هنا على هيئة «موقف»: نصٌّ حرفيّ، وقائله، والكتاب والجزء والصفحة — أو موضعه في النصّ إن كان الكتاب بلا ترقيم صفحات.';
      return;
    }
    statusEl.textContent = 'الأسئلة المنشورة بإذن الفريق، بلا أي بيانات عن السائلين.';
    visible.forEach(function (item) {
      var article = document.createElement('article');
      article.className = 'scene-card';
      var head = document.createElement('p');
      var label = document.createElement('span');
      label.className = 'eyebrow';
      label.textContent = categoryLabel(item.category) || 'سؤال';
      head.appendChild(label);
      var when = formatDate(item.publishedAt);
      if (when) {
        var time = document.createElement('time');
        time.className = 'status';
        time.setAttribute('datetime', item.publishedAt);
        time.textContent = ' · نُشر في ' + when;
        head.appendChild(time);
      }
      var question = document.createElement('h3');
      question.textContent = item.question;
      article.append(head, question);
      article.appendChild(quotesBlock(item));
      host.appendChild(article);
    });
  }

  /* يُستدعى عند فتح العرض: يحمّل مرة واحدة، ثم التصفية من الذاكرة. */
  function open() {
    if (typeof document === 'undefined') return;
    var statusEl = document.getElementById('answeredStatus');
    var filters = document.getElementById('answeredFilters');
    if (state.loaded) { buildFilters(filters); paint(); return; }
    if (state.loading) return;
    state.loading = true;
    if (statusEl) { statusEl.classList.remove('error'); statusEl.textContent = 'جارٍ تحميل الأسئلة والأجوبة…'; }
    fetch(apiBase() + '/api/answered-questions', { headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (payload) {
        state.items = normalizeItems(payload);
        state.loaded = true;
        buildFilters(filters);
        paint();
      })
      .catch(function () {
        if (statusEl) {
          statusEl.classList.add('error');
          statusEl.textContent = 'تعذر تحميل الأسئلة والأجوبة الآن. حاول مرة أخرى.';
        }
      })
      .finally(function () { state.loading = false; });
  }

  return {
    CATEGORIES: CATEGORIES,
    ALL: ALL,
    categoryLabel: categoryLabel,
    normalizeItems: normalizeItems,
    filterByCategory: filterByCategory,
    countByCategory: countByCategory,
    formatDate: formatDate,
    normalizeQuotes: normalizeQuotes,
    open: open,
    paint: paint,
    state: state
  };
});
