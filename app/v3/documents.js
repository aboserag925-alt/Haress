/* الوثائق المصورة: مخطوطات وصور وملفات PDF، بمعاينة مصغّرة وبحث بالكلمات.
   القسم لا يظهر حتى يُعلَن النشر في /v3/documents.json، ولكل وثيقة عنوان ومصدر.
   البحث الموحّد يصل إليها عبر HaressDocumentsApply، وللقسم بحثه الخاص أيضًا. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressDocuments = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TYPE_LABELS = { image: 'صورة أو مخطوطة', pdf: 'ملف PDF' };
  var ID = /^[A-Za-z0-9._-]{1,64}$/;
  var IMAGE_EXT = /\.(?:jpe?g|png|webp|avif|gif|tiff?)($|\?)/i;

  function engine() {
    if (typeof window !== 'undefined' && window.HaressLibrarySearch) return window.HaressLibrarySearch;
    if (typeof require === 'function') {
      try { return require('./library-search.js'); } catch (error) { return null; }
    }
    return null;
  }

  /* الروابط: مسار داخلي للموقع أو https فقط. لا سكربت ولا بروتوكول آخر. */
  function safeUrl(value) {
    var url = String(value || '').trim();
    if (!url) return '';
    if (/^\/(?!\/)/.test(url)) return url;
    if (/^https:\/\//i.test(url)) return url;
    return '';
  }

  function typeOf(item) {
    var declared = String(item.type || '').trim().toLowerCase();
    if (declared === 'pdf') return 'pdf';
    if (declared === 'image') return 'image';
    return /\.pdf($|\?)/i.test(String(item.file || item.url || '')) ? 'pdf' : 'image';
  }

  /* عنصر واحد صالح: معرّف آمن، عنوان، ورابط يمكن فتحه. */
  function normalizeItem(item) {
    if (!item || typeof item !== 'object') return null;
    var id = String(item.id || '').trim();
    if (!ID.test(id)) return null;
    var title = String(item.title || '').trim();
    if (!title) return null;
    var type = typeOf(item);
    var file = safeUrl(item.file || item.url);
    var image = safeUrl(item.image || item.preview || item.thumb);
    if (!file && !image) return null;
    if (type === 'image' && !image && !IMAGE_EXT.test(file)) return null;
    if (image && !IMAGE_EXT.test(image)) image = '';
    return {
      id: id,
      title: title,
      description: String(item.description || '').trim(),
      source: String(item.source || item.collection || '').trim(),
      collection: String(item.collection || '').trim(),
      year: String(item.year || item.hijri || '').trim(),
      extractedText: String(item.extractedText || item.text || '').trim(),
      type: type,
      file: file || image,
      image: image,
      preview: image || (type === 'image' ? file : '')
    };
  }

  /* الفهرس لا يُقرأ إلا إذا أعلن ملف البيانات نشره. */
  function normalizeIndex(data) {
    if (!data || data.published !== true || !Array.isArray(data.items)) return [];
    return data.items.map(normalizeItem).filter(Boolean);
  }

  function visible(items, filters) {
    filters = filters || {};
    var type = filters.type || 'all';
    var pool = (Array.isArray(items) ? items : []).filter(function (item) {
      return item && (type === 'all' || item.type === type);
    });
    var query = [filters.query, filters.localQuery].filter(Boolean).join(' ').trim();
    var shared = engine();
    if (shared) return shared.search(pool, query);
    var needle = query.toLowerCase();
    if (!needle) return pool;
    return pool.filter(function (item) {
      return [item.title, item.description, item.source, item.extractedText, item.collection].some(function (value) {
        return String(value || '').toLowerCase().indexOf(needle) >= 0;
      });
    });
  }

  /* ---- العرض في الصفحة ---- */
  function mount() {
    if (typeof document === 'undefined') return null;
    var section = document.getElementById('documentsSection');
    var host = document.getElementById('documentItems');
    if (!section || !host) return null;
    var input = document.getElementById('documentSearch');
    var typeSelect = document.getElementById('documentTypeFilter');
    var statusLine = document.getElementById('documentsStatus');
    var state = { items: [], type: 'all', localQuery: '', externalQuery: '' };
    function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }

    function card(item) {
      var article = document.createElement('article'); article.className = 'doc-card';
      var open = document.createElement('a');
      open.className = 'doc-preview'; open.href = item.file; open.target = '_blank'; open.rel = 'noopener noreferrer';
      open.setAttribute('aria-label', 'فتح: ' + item.title);
      if (item.preview) {
        var img = document.createElement('img');
        img.src = item.preview; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
        open.appendChild(img);
      } else {
        var badge = document.createElement('span'); badge.className = 'doc-badge'; badge.textContent = 'PDF';
        open.appendChild(badge);
      }
      var title = document.createElement('h4'); title.textContent = item.title;
      var meta = document.createElement('p'); meta.className = 'doc-meta';
      meta.textContent = [item.source, TYPE_LABELS[item.type] || '', item.year ? arDigits(item.year) : ''].filter(Boolean).join(' · ');
      article.append(open, title);
      if (meta.textContent) article.appendChild(meta);
      if (item.description) { var description = document.createElement('p'); description.className = 'doc-desc'; description.textContent = item.description; article.appendChild(description); }
      var action = document.createElement('a'); action.className = 'outline-action'; action.href = item.file;
      action.target = '_blank'; action.rel = 'noopener noreferrer'; action.textContent = item.type === 'pdf' ? 'فتح الملف' : 'فتح بالحجم الكامل';
      article.appendChild(action);
      return article;
    }

    function render() {
      var list = visible(state.items, { type: state.type, query: state.externalQuery, localQuery: state.localQuery });
      host.replaceChildren();
      list.forEach(function (item) { host.appendChild(card(item)); });
      var query = String(state.externalQuery || state.localQuery || '').trim();
      if (statusLine) {
        if (!state.items.length) statusLine.textContent = 'جارٍ تحميل الوثائق…';
        else if (!list.length) statusLine.textContent = 'لا وثائق تطابق البحث أو التصفية.';
        else statusLine.textContent = 'عدد الوثائق: ' + arDigits(list.length) + ' من ' + arDigits(state.items.length);
      }
      section.hidden = query ? !list.length : !state.items.length;
      /* الوثائق تُحمَّل بعد البحث أحيانًا: يُحدَّث سطر النتائج حين يصل الفهرس. */
      if (state.externalQuery && window.HaressV3Runtime && typeof window.HaressV3Runtime.refreshLibrarySearch === 'function') {
        window.HaressV3Runtime.refreshLibrarySearch();
      }
    }

    if (input) input.addEventListener('input', function () { state.localQuery = input.value; render(); });
    if (typeSelect) typeSelect.addEventListener('change', function () { state.type = typeSelect.value; render(); });

    fetch('/v3/documents.json', { headers: { Accept: 'application/json' } })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        state.items = normalizeIndex(data);
        if (!state.items.length) { section.hidden = true; return; }
        render();
      })
      .catch(function () { section.hidden = true; });

    window.HaressDocumentsApply = function (query) { state.externalQuery = String(query || ''); render(); };
    return state;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
  }

  return {
    TYPE_LABELS: TYPE_LABELS,
    safeUrl: safeUrl,
    normalizeItem: normalizeItem,
    normalizeIndex: normalizeIndex,
    visible: visible
  };
});
