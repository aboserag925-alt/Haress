/* المكتبة الشيعية: كتب كاملة في قسمها، ببحث مستقل وتصفية بالتصنيف والمصدر.
   البيانات من فهرس النصوص نفسه (/v3/texts/index.json، قسم shia)، وأي تصنيف أو مصدر
   أو رابط نسخة مطبوعة يأتي من ملف التغطية /v3/shia-library.json أو من فهرس النصوص
   من غير أن يتغير الكود. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressShiaLibrary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var UNCLASSIFIED = 'غير مصنّف';
  /* التصنيفات الثلاثة التي يريدها الشيخ، و«غير مصنّف» لكل كتاب لم يُصنَّف بعد. */
  var CLASSIFICATIONS = ['شبهة', 'رواية', 'تصحيح وتضعيف', UNCLASSIFIED];

  function engine() {
    if (typeof window !== 'undefined' && window.HaressLibrarySearch) return window.HaressLibrarySearch;
    if (typeof require === 'function') {
      try { return require('./library-search.js'); } catch (error) { return null; }
    }
    return null;
  }

  function safeHref(value) {
    var href = String(value || '').trim();
    if (!href) return '';
    if (/^\/(?!\/)/.test(href)) return href;
    if (/^https:\/\//i.test(href)) return href;
    return '';
  }

  /* كتب القسم الشيعي كما أنتجها البناء: كتب كاملة، لا مواضيع ولا شبهات مفردة. */
  function booksFromIndex(index) {
    var books = index && Array.isArray(index.books) ? index.books : [];
    return books.filter(function (book) {
      return book && book.section === 'shia' && /^[a-z0-9-]+$/.test(String(book.id || '')) && book.title && Number(book.chunks) > 0;
    }).map(function (book) {
      return {
        id: String(book.id),
        title: String(book.title),
        author: String(book.author || ''),
        subject: String(book.subject || ''),
        died_ah: book.died_ah || null,
        classification: UNCLASSIFIED,
        source: String(book.author || 'مصدر غير محدد'),
        note: '',
        href: '/v3/text-reader.html?book=' + encodeURIComponent(book.id),
        official_url: safeHref(book.official_url)
      };
    });
  }

  /* تغطية اختيارية: تصنيف الكتاب أو تصحيح مصدره أو إضافة كتاب لم ينتجه البناء بعد. */
  function merge(books, overlay) {
    var out = (Array.isArray(books) ? books : []).map(function (book) { return Object.assign({}, book); });
    var byId = {};
    out.forEach(function (book) { byId[book.id] = book; });
    var entries = overlay && Array.isArray(overlay.items) ? overlay.items : [];
    entries.forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      var id = String(entry.id || entry.bookId || '').trim();
      var classification = String(entry.classification || '').trim();
      var source = String(entry.source || '').trim();
      var note = String(entry.note || '').trim();
      var target = id && byId[id] ? byId[id] : null;
      if (target) {
        if (CLASSIFICATIONS.indexOf(classification) >= 0) target.classification = classification;
        if (source) target.source = source;
        if (note) target.note = note;
        return;
      }
      if (!id || !entry.title) return;
      var href = safeHref(entry.href || entry.url);
      if (!href) return;
      out.push({
        id: id,
        title: String(entry.title),
        author: String(entry.author || ''),
        subject: String(entry.subject || ''),
        died_ah: entry.died_ah || null,
        classification: CLASSIFICATIONS.indexOf(classification) >= 0 ? classification : UNCLASSIFIED,
        source: source || 'مصدر غير محدد',
        note: note,
        href: href,
        official_url: ''
      });
    });
    return out;
  }

  function classifications(items) {
    var present = [];
    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (item && CLASSIFICATIONS.indexOf(item.classification) >= 0 && present.indexOf(item.classification) < 0) present.push(item.classification);
    });
    return CLASSIFICATIONS.filter(function (name) { return present.indexOf(name) >= 0; });
  }

  function sources(items) {
    var out = [];
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var source = String(item && item.source || '').trim();
      if (source && out.indexOf(source) < 0) out.push(source);
    });
    return out.sort(function (a, b) { return a.localeCompare(b, 'ar'); });
  }

  function visible(items, filters) {
    filters = filters || {};
    var classification = filters.classification || 'all';
    var source = filters.source || 'all';
    var pool = (Array.isArray(items) ? items : []).filter(function (item) {
      if (!item) return false;
      if (classification !== 'all' && item.classification !== classification) return false;
      if (source !== 'all' && item.source !== source) return false;
      return true;
    });
    var shared = engine();
    if (shared) return shared.search(pool, filters.query || '');
    var needle = String(filters.query || '').trim();
    if (!needle) return pool;
    return pool.filter(function (item) {
      return [item.title, item.author, item.subject, item.source, item.classification, item.note].some(function (value) {
        return String(value || '').indexOf(needle) >= 0;
      });
    });
  }

  /* ---- العرض في الصفحة ---- */
  function mount() {
    if (typeof document === 'undefined') return;
    var section = document.getElementById('shiaBooksSection');
    var host = document.getElementById('shiaBookItems');
    if (!section || !host) return;
    var input = document.getElementById('shiaSearch');
    var sourceSelect = document.getElementById('shiaSourceFilter');
    var chips = document.getElementById('shiaClassifications');
    var statusLine = document.getElementById('shiaStatus');
    /* زر المحاولة: يُنشأ هنا إن لم يكن في الصفحة، فلا قسم يختفي بلا تفسير. */
    var retry = document.getElementById('shiaRetry') || addRetryButton();
    function addRetryButton() {
      var button = document.createElement('button');
      button.type = 'button'; button.id = 'shiaRetry'; button.className = 'outline-action';
      button.textContent = 'جرّب تاني'; button.hidden = true;
      section.insertBefore(button, host);
      return button;
    }
    var state = { items: [], classification: 'all', source: 'all', query: '' };
    var shared = engine();

    function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }

    function card(item) {
      var article = document.createElement('article'); article.className = 'v3-library-entry';
      var title = document.createElement('h3');
      var link = document.createElement('a'); link.href = item.href; link.textContent = item.title;
      title.appendChild(link);
      var meta = document.createElement('p'); meta.className = 'library-card-meta';
      meta.textContent = ['المصدر: ' + item.source, item.subject, item.died_ah ? 'ت ' + arDigits(item.died_ah) + 'هـ' : ''].filter(Boolean).join(' · ');
      var badge = document.createElement('span');
      badge.className = 'shia-classification' + (item.classification === UNCLASSIFIED ? ' is-unclassified' : '');
      badge.textContent = item.classification;
      article.append(title, meta, badge);
      if (item.note) { var note = document.createElement('p'); note.textContent = item.note; article.appendChild(note); }
      var actions = document.createElement('div'); actions.className = 'library-card-actions';
      var external = /^https:\/\//i.test(String(item.href || ''));
      var action = document.createElement('a'); action.className = 'gold-action'; action.href = item.href;
      action.textContent = external ? 'اقرأ الكتاب على المصدر ↗' : 'اقرأ الكتاب';
      if (external) { action.target = '_blank'; action.rel = 'noopener noreferrer'; }
      actions.appendChild(action);
      /* كتاب عندنا نصه الكامل، وله كمان نسخة مطبوعة على الشبكة نرجّع القرّاء إليها. */
      if (item.official_url && item.official_url !== item.href) {
        var printed = document.createElement('a'); printed.className = 'outline-action'; printed.href = item.official_url;
        printed.target = '_blank'; printed.rel = 'noopener noreferrer'; printed.textContent = 'النسخة المطبوعة ↗';
        actions.appendChild(printed);
      }
      article.appendChild(actions);
      return article;
    }

    function renderChips() {
      if (!chips) return;
      chips.replaceChildren();
      var names = ['all'].concat(classifications(state.items));
      names.forEach(function (name) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'outline-action shia-chip';
        button.textContent = name === 'all' ? 'الكل' : name;
        button.dataset.classification = name;
        button.setAttribute('aria-pressed', name === state.classification ? 'true' : 'false');
        button.addEventListener('click', function () {
          state.classification = name;
          Array.prototype.forEach.call(chips.querySelectorAll('.shia-chip'), function (chip) {
            chip.setAttribute('aria-pressed', chip.dataset.classification === name ? 'true' : 'false');
          });
          render();
        });
        chips.appendChild(button);
      });
    }

    function renderSources() {
      if (!sourceSelect) return;
      var names = sources(state.items);
      sourceSelect.replaceChildren();
      var all = document.createElement('option'); all.value = 'all'; all.textContent = 'كل المصادر'; sourceSelect.appendChild(all);
      names.forEach(function (name) { var option = document.createElement('option'); option.value = name; option.textContent = name; sourceSelect.appendChild(option); });
      sourceSelect.value = names.indexOf(state.source) >= 0 ? state.source : 'all';
      state.source = sourceSelect.value;
    }

    function render() {
      var list = visible(state.items, state);
      host.replaceChildren();
      list.forEach(function (item) { host.appendChild(card(item)); });
      /* القسم يظهر دائمًا بعد التحميل: إما بالكتب أو برسالة صريحة، فلا يختفي بلا تفسير. */
      section.hidden = false;
      if (!state.items.length) return;
      if (statusLine) {
        if (!list.length) statusLine.textContent = 'لا كتب تطابق البحث أو التصفية.';
        else statusLine.textContent = 'عدد الكتب: ' + arDigits(list.length) + ' من ' + arDigits(state.items.length);
      }
    }
    function setStatus(text) { if (statusLine) statusLine.textContent = text || ''; }
    function setRetry(visible) { if (retry) retry.hidden = !visible; }

    if (input) input.addEventListener('input', function () { state.query = input.value; render(); });
    if (sourceSelect) sourceSelect.addEventListener('change', function () { state.source = sourceSelect.value; render(); });

    /* فهرس النصوص (/v3/texts/index.json) ثم ملف التغطية: إما كتب، أو «لا توجد كتب منشورة حاليًا»،
       وإذا فشل التحميل رسالة صريحة مع زر «جرّب تاني». لا يُخفى القسم في أي حال. */
    function load() {
      section.hidden = false;
      setStatus('جارٍ تحميل المكتبة الشيعية…');
      setRetry(false);
      fetch('/v3/texts/index.json', { headers: { Accept: 'application/json' } })
        .then(function (response) {
          if (!response.ok) throw new Error('Text index request failed');
          return response.json();
        })
        .then(function (index) {
          var books = booksFromIndex(index);
          if (!books.length) { state.items = []; setStatus('لا توجد كتب منشورة حاليًا.'); return null; }
          return fetch('/v3/shia-library.json', { headers: { Accept: 'application/json' } })
            .then(function (response) { return response.ok ? response.json() : null; })
            .catch(function () { return null; })
            .then(function (overlay) {
              state.items = merge(books, overlay);
              renderChips(); renderSources(); render();
            });
        })
        .catch(function () { state.items = []; host.replaceChildren(); setStatus('تعذّر تحميل الكتب. تحقّق من اتصالك ثم أعد المحاولة.'); setRetry(true); });
    }
    if (retry) retry.addEventListener('click', function () { load(); });
    load();
    return state;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
  }

  return {
    UNCLASSIFIED: UNCLASSIFIED,
    CLASSIFICATIONS: CLASSIFICATIONS,
    booksFromIndex: booksFromIndex,
    merge: merge,
    classifications: classifications,
    sources: sources,
    visible: visible
  };
});
