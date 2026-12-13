/* الوثائق المصورة: مخطوطات وصور ووثائق من قنوات تليجرام العامة، في شبكة مصغّرات
   وعارض واحد يفتح الصورة بالحجم الكامل مع تكبير وتنقّل وتحميل.
   المصدر الأول هو /api/telegram-documents (يقرأ القنوات وقت الطلب)، ويُضم إليه
   /v3/documents.json للوثائق المنسّقة يدويًا (ملفات PDF مثلًا).
   البحث الموحّد يصل إلى القسم عبر HaressDocumentsApply، وللقسم بحثه وتصنيفه أيضًا. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressDocuments = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TYPE_LABELS = { image: 'صورة أو مخطوطة', pdf: 'ملف PDF' };
  var ID = /^[A-Za-z0-9._-]{1,120}$/;
  var IMAGE_EXT = /\.(?:jpe?g|png|webp|avif|gif|tiff?)($|\?)/i;
  var ZOOM_STEPS = [1, 1.5, 2, 3, 4];
  var ALL = 'all';
  var SYNONYM_GROUPS = [];
  function setSynonyms(groups) {
    SYNONYM_GROUPS = (Array.isArray(groups) ? groups : []).filter(function (group) {
      return group && group.label && Array.isArray(group.terms) && group.terms.length;
    });
  }
  function synonymGroups() { return SYNONYM_GROUPS; }
  function normalizeText(value) {
    var shared = engine();
    if (shared && shared.normalize) return shared.normalize(value);
    return String(value || '').toLowerCase().replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '').replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/\u0649/g, '\u064A').replace(/\u0629/g, '\u0647');
  }
  /* مطابقة متسامحة: «ال» التعريف اختيارية في أول كل كلمة. */
  function looseText(value) {
    return normalizeText(value).split(' ').map(function (word) {
      return word.length > 3 && word.indexOf('ال') === 0 ? word.slice(2) : word;
    }).join(' ');
  }

  /* كل صيغ الكلمة: الأصل + كل مرادفات مجموعته المشهورة (كسر الضلع، الرزية…). */
  function expandQuery(query) {
    var base = normalizeText(query).trim();
    if (!base) return [];
    var phrases = [base];
    var looseBase = looseText(query);
    SYNONYM_GROUPS.forEach(function (group) {
      var terms = group.terms.map(normalizeText).filter(Boolean);
      var hit = terms.some(function (term) {
        if (!term) return false;
        return base.indexOf(term) >= 0 || term.indexOf(base) >= 0 ||
          looseBase.indexOf(looseText(term)) >= 0 || looseText(term).indexOf(looseBase) >= 0;
      });
      if (!hit) return;
      terms.forEach(function (term) { if (phrases.indexOf(term) < 0) phrases.push(term); });
    });
    return phrases;
  }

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

  /* عنصر من الفهرس المنسّق (/v3/documents.json): معرّف آمن، عنوان، ورابط يُفتح. */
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
      collection: String(item.collection || item.source || '').trim(),
      collectionKey: String(item.collection || item.source || '').trim(),
      year: String(item.year || item.hijri || '').trim(),
      extractedText: String(item.extractedText || item.text || '').trim(),
      type: type,
      file: file || image,
      image: image,
      preview: image || (type === 'image' ? file : ''),
      postUrl: safeUrl(item.postUrl || item.post || '')
    };
  }

  /* الفهرس المنسّق لا يُقرأ إلا إذا أعلن ملف البيانات نشره. */
  function normalizeIndex(data) {
    if (!data || data.published !== true || !Array.isArray(data.items)) return [];
    return data.items.map(normalizeItem).filter(Boolean);
  }

  /* عنصر من /api/telegram-documents: صورة من مصدرها، ومعها رابط المنشور واسم القناة. */
  function normalizeApiItem(item) {
    if (!item || typeof item !== 'object') return null;
    var id = String(item.id || '').trim();
    if (!ID.test(id)) return null;
    var images = (Array.isArray(item.images) ? item.images : []).map(safeUrl).filter(function (url) { return url && IMAGE_EXT.test(url); });
    if (!images.length) {
      var single = safeUrl(item.image || item.thumb || item.preview);
      if (single && IMAGE_EXT.test(single)) images = [single];
    }
    if (!images.length) return null;
    var image = images[0];
    var title = String(item.title || '').trim() || 'وثيقة مصورة';
    return {
      id: id,
      title: title,
      number: String(item.number || '').trim(),
      description: String(item.description || '').trim(),
      /* اسم القناة لا يظهر في الواجهة: يبقى مفتاحًا داخليًا للتصنيف فقط. */
      source: '',
      collection: '',
      collectionKey: String(item.channel || '').trim() || ALL,
      year: '',
      extractedText: '',
      type: 'image',
      file: image,
      image: image,
      preview: image,
      images: images,
      count: images.length,
      postUrl: safeUrl(item.postUrl || ''),
      postId: Number(item.postId) || 0
    };
  }

  function normalizeApiIndex(data) {
    if (!data || !Array.isArray(data.items)) return [];
    return data.items.map(normalizeApiItem).filter(Boolean);
  }

  /* تصنيف بسيط: مجموعة لكل قناة مصدر، ومعها عدد وثائقها. */
  function collectionsOf(items) {
    var seen = {};
    var list = [];
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var key = item && (item.collectionKey || item.collection);
      if (!key || seen[key]) return;
      seen[key] = true;
      /* التسمية محايدة: اسم القناة المصدر لا يُعرض للزائر. */
      var position = list.length + 1;
      var label = item.collection || item.source || ('وثائق ومخطوطات ' + String(position).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }));
      list.push({ key: key, label: label, count: 0 });
    });
    list.forEach(function (entry) {
      entry.count = items.filter(function (item) { return item && (item.collectionKey || item.collection) === entry.key; }).length;
    });
    return list;
  }

  function visible(items, filters) {
    filters = filters || {};
    var type = filters.type || ALL;
    var collection = filters.collection || ALL;
    var pool = (Array.isArray(items) ? items : []).filter(function (item) {
      if (!item) return false;
      if (type !== ALL && item.type !== type) return false;
      if (collection !== ALL && (item.collectionKey || item.collection) !== collection) return false;
      return true;
    });
    var query = [filters.query, filters.localQuery].filter(Boolean).join(' ').trim();
    var phrases = expandQuery(query);
    if (phrases.length > 1) {
      var hits = [];
      var loosePhrases = phrases.map(looseText);
      pool.forEach(function (item) {
        var title = looseText(item.title);
        var body = looseText([item.description, item.collection, item.extractedText].filter(Boolean).join(' '));
        var inTitle = loosePhrases.some(function (phrase) { return phrase && title.indexOf(phrase) >= 0; });
        var inBody = loosePhrases.some(function (phrase) { return phrase && body.indexOf(phrase) >= 0; });
        if (inTitle || inBody) hits.push({ item: item, weight: inTitle ? 2 : 1 });
      });
      hits.sort(function (a, b) { return b.weight - a.weight; });
      return hits.map(function (hit) { return hit.item; });
    }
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

  /* ---- تصفّح الأرشيف (نقي، يُختبر بلا صفحة) ---- */
  /* دمج صفحة جديدة في القائمة بلا تكرار، وإرجاع عدد المضاف. */
  function mergeDocuments(target, seen, items) {
    var added = 0;
    (items || []).forEach(function (item) {
      if (!item || !item.id || seen[item.id]) return;
      seen[item.id] = true;
      target.push(item);
      added += 1;
    });
    return added;
  }

  /* موضع التصفّح كما يقبله المسار: h1:id,h2:id. */
  function cursorParam(next) {
    return Object.keys(next || {})
      .filter(function (handle) { return next[handle]; })
      .sort()
      .map(function (handle) { return handle + ':' + next[handle]; })
      .join(',');
  }

  /* هل يستمر التحميل؟ نعم لو المسار قال more وفي موضع جديد لم نقرأه. */
  function nextCursor(next, seenCursors) {
    var param = cursorParam(next);
    if (!param) return '';
    if (seenCursors && seenCursors[param]) return '';
    if (seenCursors) seenCursors[param] = true;
    return param;
  }

  /* ---- حسابات العارض (نقية، تُختبر بلا صفحة) ---- */
  function zoomStep(zoom, direction) {
    var current = Number(zoom) || 1;
    if (direction > 0) {
      for (var i = 0; i < ZOOM_STEPS.length; i += 1) if (ZOOM_STEPS[i] > current + 0.001) return ZOOM_STEPS[i];
      return ZOOM_STEPS[ZOOM_STEPS.length - 1];
    }
    for (var j = ZOOM_STEPS.length - 1; j >= 0; j -= 1) if (ZOOM_STEPS[j] < current - 0.001) return ZOOM_STEPS[j];
    return ZOOM_STEPS[0];
  }

  function stepIndex(index, length, direction) {
    var count = Number(length) || 0;
    if (count <= 0) return 0;
    var current = Number(index) || 0;
    return (current + (direction > 0 ? 1 : -1) + count) % count;
  }

  function zoomLabel(zoom) {
    var percent = String(Math.round((Number(zoom) || 1) * 100));
    return percent.replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }) + '٪';
  }

  function documentPhase(state, matches) {
    if (!state.items.length && state.loading) return 'loading';
    if (!state.items.length) return state.failed ? 'failed' : 'empty';
    return matches ? 'ready' : 'no-matches';
  }

  /* ---- العرض في الصفحة ---- */
  function mount() {
    if (typeof document === 'undefined') return null;
    var section = document.getElementById('documentsSection');
    var host = document.getElementById('documentItems');
    if (!section || !host) return null;
    var input = document.getElementById('documentSearch');
    var typeSelect = document.getElementById('documentTypeFilter');
    var chipsHost = document.getElementById('documentCollections');
    var statusLine = document.getElementById('documentsStatus');
    var moreButton = document.getElementById('documentMore');
    var retryButton = document.getElementById('documentRetry');
    var state = { items: [], type: ALL, collection: ALL, localQuery: '', externalQuery: '', failed: false, loading: true };
    var viewer = null;

    function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }

    function renderChips() {
      if (!chipsHost) return;
      var collections = collectionsOf(state.items);
      chipsHost.replaceChildren();
      if (collections.length < 2) { chipsHost.hidden = true; return; }
      chipsHost.hidden = false;
      var entries = [{ key: ALL, label: 'الكل', count: state.items.length }].concat(collections);
      entries.forEach(function (entry) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'doc-chip';
        chip.dataset.collection = entry.key;
        chip.setAttribute('aria-pressed', String(state.collection === entry.key));
        chip.textContent = entry.label + ' (' + arDigits(entry.count) + ')';
        chip.addEventListener('click', function () {
          state.collection = entry.key;
          render();
        });
        chipsHost.appendChild(chip);
      });
    }

    function card(item) {
      var article = document.createElement('article');
      article.className = 'doc-card';
      var open = document.createElement('button');
      open.type = 'button';
      open.className = 'doc-preview';
      open.setAttribute('aria-label', 'فتح: ' + item.title);
      if (item.preview) {
        var img = document.createElement('img');
        img.src = item.preview; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
        open.appendChild(img);
      } else {
        var badge = document.createElement('span'); badge.className = 'doc-badge'; badge.textContent = 'PDF';
        open.appendChild(badge);
      }
      open.addEventListener('click', function () { openViewer(item); });
      var title = document.createElement('h4'); title.textContent = item.title;
      article.append(open, title);
      var meta = document.createElement('p'); meta.className = 'doc-meta';
      var countLabel = item.count > 1 ? arDigits(item.count) + ' صور' : '';
      meta.textContent = [item.number, countLabel, item.type === 'pdf' ? TYPE_LABELS.pdf : '', item.year ? arDigits(item.year) : ''].filter(Boolean).join(' · ');
      if (meta.textContent) article.appendChild(meta);
      if (item.description && item.description !== item.title) {
        var description = document.createElement('p'); description.className = 'doc-desc';
        description.textContent = item.description;
        article.appendChild(description);
      }
      return article;
    }

    function render() {
      var list = visible(state.items, { type: state.type, collection: state.collection, query: state.externalQuery, localQuery: state.localQuery });
      host.replaceChildren();
      list.forEach(function (item) { host.appendChild(card(item)); });
      renderChips();
      if (moreButton) moreButton.hidden = !(state.more && !state.loading);
      if (typeSelect) {
        var kinds = {};
        state.items.forEach(function (item) { kinds[item.type] = true; });
        var kindCount = Object.keys(kinds).length;
        typeSelect.closest('label').hidden = kindCount < 2;
      }
      var phase = documentPhase(state, list.length);
      if (retryButton) retryButton.hidden = !state.failed || state.loading;
      if (statusLine) {
        if (phase === 'loading') statusLine.textContent = 'جارٍ تحميل الوثائق…';
        else if (phase === 'failed') statusLine.textContent = 'تعذّر تحميل الوثائق الآن. جرّب إعادة التحميل.';
        else if (phase === 'empty') statusLine.textContent = 'لا وثائق متاحة الآن؛ المصدر لم يُرجع صورًا.';
        else if (phase === 'no-matches') statusLine.textContent = 'لا وثائق تطابق البحث أو التصفية.';
        else {
          statusLine.textContent = 'عدد الوثائق: ' + arDigits(list.length) + ' من ' + arDigits(state.items.length) +
            (state.loading ? ' · جارٍ تحميل بقية الأرشيف…' : state.failed ? ' · تعذّر تحميل بقية الأرشيف.' : '');
        }
      }
      section.hidden = Boolean(String(state.externalQuery || '').trim() && !list.length);
      /* الوثائق تُحمَّل بعد البحث أحيانًا: يُحدَّث سطر النتائج حين يصل الفهرس. */
      if (state.externalQuery && window.HaressV3Runtime && typeof window.HaressV3Runtime.refreshLibrarySearch === 'function') {
        window.HaressV3Runtime.refreshLibrarySearch();
      }
    }

    /* ---- العارض: صورة بالحجم الكامل، تكبير، تنقّل، تحميل ---- */
    function buildViewer() {
      var overlay = document.createElement('div');
      overlay.className = 'doc-viewer';
      overlay.id = 'documentViewer';
      overlay.hidden = true;
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'documentViewerTitle');
      overlay.innerHTML = [
        '<div class="doc-viewer-bar">',
        '<p class="doc-viewer-title" id="documentViewerTitle"></p>',
        '<div class="doc-viewer-tools">',
        '<button type="button" class="doc-tool" data-act="zoom-out" aria-label="تصغير">−</button>',
        '<button type="button" class="doc-tool doc-zoom-label" data-act="zoom-reset" aria-label="إعادة الحجم الأصلي">١٠٠٪</button>',
        '<button type="button" class="doc-tool" data-act="zoom-in" aria-label="تكبير">+</button>',
        '<a class="doc-tool doc-download" data-act="download" href="#" download>تحميل</a>',
        '<a class="doc-tool doc-source" data-act="source" href="#" target="_blank" rel="noopener noreferrer">المصدر ↗</a>',
        '<button type="button" class="doc-tool doc-close" data-act="close" aria-label="إغلاق العارض">×</button>',
        '</div></div>',
        '<button type="button" class="doc-nav doc-nav-prev" data-act="prev" aria-label="الوثيقة السابقة">‹</button>',
        '<div class="doc-stage" data-act="stage"><img class="doc-viewer-image" alt=""><span class="doc-viewer-note" hidden></span></div>',
        '<button type="button" class="doc-nav doc-nav-next" data-act="next" aria-label="الوثيقة التالية">›</button>',
        '<p class="doc-viewer-counter"></p>'
      ].join('');
      document.body.appendChild(overlay);

      var view = { list: [], index: 0, zoom: 1, x: 0, y: 0, lastFocus: null, drag: null };
      var title = overlay.querySelector('#documentViewerTitle');
      var counter = overlay.querySelector('.doc-viewer-counter');
      var stage = overlay.querySelector('.doc-stage');
      var image = overlay.querySelector('.doc-viewer-image');
      var note = overlay.querySelector('.doc-viewer-note');
      var download = overlay.querySelector('[data-act="download"]');
      var source = overlay.querySelector('[data-act="source"]');
      var zoomLabelEl = overlay.querySelector('[data-act="zoom-reset"]');
      var closeButton = overlay.querySelector('[data-act="close"]');
      var prevButton = overlay.querySelector('[data-act="prev"]');
      var nextButton = overlay.querySelector('[data-act="next"]');

      function applyTransform() {
        image.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')';
        stage.classList.toggle('is-zoomed', view.zoom > 1);
        zoomLabelEl.textContent = zoomLabel(view.zoom);
      }

      function resetTransform() {
        view.zoom = 1; view.x = 0; view.y = 0;
        applyTransform();
      }

      function proxyUrl(url, download) {
        return '/api/telegram-documents/image?u=' + encodeURIComponent(url) + (download ? '&download=1' : '');
      }

      function show(index) {
        if (!view.list.length) return;
        view.index = (index + view.list.length) % view.list.length;
        var entry = view.list[view.index];
        var item = entry.item;
        title.textContent = item.title;
        title.dataset.number = item.number || '';
        counter.textContent = arDigits(view.index + 1) + ' من ' + arDigits(view.list.length) + (entry.parts > 1 ? ' · صورة ' + arDigits(entry.part) + ' من ' + arDigits(entry.parts) : '');
        note.hidden = true;
        image.alt = item.title;
        image.src = entry.src;
        image.dataset.retried = '';
        resetTransform();
        if (item.postUrl) { source.href = item.postUrl; source.hidden = false; }
        else { source.hidden = true; }
        if (item.type === 'image') {
          download.href = proxyUrl(entry.src, true);
          download.setAttribute('download', '');
        } else {
          download.href = item.file;
          download.setAttribute('download', '');
        }
        prevButton.hidden = view.list.length < 2;
        nextButton.hidden = view.list.length < 2;
      }

      function close() {
        overlay.hidden = true;
        document.documentElement.classList.remove('doc-viewer-open');
        image.removeAttribute('src');
        if (view.lastFocus && typeof view.lastFocus.focus === 'function') view.lastFocus.focus();
      }

      function step(direction) { show(stepIndex(view.index, view.list.length, direction)); }

      overlay.addEventListener('click', function (event) {
        var target = event.target.closest('[data-act]');
        if (!target) return;
        var act = target.dataset.act;
        if (act === 'close') { close(); return; }
        if (act === 'prev') { step(-1); return; }
        if (act === 'next') { step(1); return; }
        if (act === 'zoom-in') { view.zoom = zoomStep(view.zoom, 1); applyTransform(); return; }
        if (act === 'zoom-out') { view.zoom = zoomStep(view.zoom, -1); if (view.zoom === 1) { view.x = 0; view.y = 0; } applyTransform(); return; }
        if (act === 'zoom-reset') { resetTransform(); return; }
        if (act === 'stage' && event.target === stage) { close(); }
      });

      image.addEventListener('error', function () {
        /* الصورة من مصدرها قد تتعذّر: محاولة واحدة عبر تمرير العامل ثم رسالة واضحة. */
        if (image.dataset.retried !== '1' && /^https:/.test(image.src)) {
          image.dataset.retried = '1';
          image.src = proxyUrl(image.src, false);
          return;
        }
        note.textContent = 'تعذّر تحميل الصورة الآن. جرّب «المصدر» لفتح المنشور الأصلي.';
        note.hidden = false;
      });

      image.addEventListener('dblclick', function () {
        if (view.zoom > 1) resetTransform();
        else { view.zoom = zoomStep(1, 1); applyTransform(); }
      });

      stage.addEventListener('wheel', function (event) {
        if (!overlay.hidden) event.preventDefault();
        view.zoom = zoomStep(view.zoom, event.deltaY < 0 ? 1 : -1);
        if (view.zoom === 1) { view.x = 0; view.y = 0; }
        applyTransform();
      }, { passive: false });

      stage.addEventListener('pointerdown', function (event) {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        view.drag = { x: event.clientX, y: event.clientY, ox: view.x, oy: view.y, moved: false };
        if (view.zoom > 1 && stage.setPointerCapture) stage.setPointerCapture(event.pointerId);
      });

      stage.addEventListener('pointermove', function (event) {
        if (!view.drag) return;
        var dx = event.clientX - view.drag.x;
        var dy = event.clientY - view.drag.y;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) view.drag.moved = true;
        if (view.zoom > 1) {
          view.x = view.drag.ox + dx;
          view.y = view.drag.oy + dy;
          applyTransform();
        }
      });

      stage.addEventListener('pointerup', function (event) {
        var drag = view.drag;
        view.drag = null;
        if (!drag) return;
        var dx = event.clientX - drag.x;
        if (view.zoom === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(event.clientY - drag.y)) {
          /* السحب أفقي والحجم الأصلي: تنقّل. المحتوى عربي، فالسحب لليسار يعرض التالي. */
          step(dx < 0 ? 1 : -1);
        }
      });

      stage.addEventListener('pointercancel', function () { view.drag = null; });

      document.addEventListener('keydown', function (event) {
        if (overlay.hidden) return;
        if (event.key === 'Escape') { event.preventDefault(); close(); return; }
        if (event.key === 'ArrowLeft') { event.preventDefault(); step(1); return; }
        if (event.key === 'ArrowRight') { event.preventDefault(); step(-1); return; }
        if (event.key === '+' || event.key === '=') { event.preventDefault(); view.zoom = zoomStep(view.zoom, 1); applyTransform(); return; }
        if (event.key === '-' || event.key === '_') { event.preventDefault(); view.zoom = zoomStep(view.zoom, -1); applyTransform(); return; }
        if (event.key === '0') { event.preventDefault(); resetTransform(); return; }
        if (event.key === 'Tab') {
          var focusable = overlay.querySelectorAll('button:not([hidden]), a:not([hidden])');
          if (!focusable.length) return;
          var first = focusable[0];
          var last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      });

      return {
        open: function (entries, start) {
          view.list = entries;
          view.lastFocus = document.activeElement;
          overlay.hidden = false;
          document.documentElement.classList.add('doc-viewer-open');
          show(start || 0);
          closeButton.focus();
        }
      };
    }

    /* كل صور كل وثيقة في تسلسل واحد: الألبوم يتفتح صوره وراء بعض. */
    function viewerEntries(docs) {
      var entries = [];
      (docs || []).forEach(function (doc) {
        var images = doc.images && doc.images.length ? doc.images : [doc.file];
        images.forEach(function (src, index) {
          entries.push({ item: doc, src: src, part: index + 1, parts: images.length });
        });
      });
      return entries;
    }

    function openViewer(item) {
      if (!viewer) viewer = buildViewer();
      var list = visible(state.items, { type: state.type, collection: state.collection, query: state.externalQuery, localQuery: state.localQuery });
      if (!list.length) list = state.items;
      var entries = viewerEntries(list);
      var start = 0;
      for (var i = 0; i < entries.length; i += 1) { if (entries[i].item === item) { start = i; break; } }
      viewer.open(entries, start);
    }

    var suggestions = document.getElementById('documentSuggestions');
    function renderSuggestions() {
      if (!suggestions) return;
      var groups = synonymGroups();
      suggestions.replaceChildren();
      if (!groups.length) { suggestions.hidden = true; return; }
      suggestions.hidden = false;
      groups.forEach(function (group) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'doc-chip';
        chip.textContent = group.label;
        chip.addEventListener('click', function () {
          if (input) input.value = group.label;
          state.localQuery = group.label;
          render();
        });
        suggestions.appendChild(chip);
      });
    }

    if (moreButton) {
      moreButton.addEventListener('click', function () {
        if (state.loading) return;
        state.loading = true;
        moreButton.hidden = true;
        render();
        loadLive(cursorParam(state.next), true);
      });
    }

    if (input) input.addEventListener('input', function () { state.localQuery = input.value; render(); });
    if (typeSelect) typeSelect.addEventListener('change', function () { state.type = typeSelect.value; render(); });

    function readCurated() {
      return fetch('/v3/documents.json', { headers: { Accept: 'application/json' } })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (data) { return normalizeIndex(data); })
        .catch(function () { return []; });
    }

    /* الأرشيف على دفعات: الفهرس المحلي ثم أول صفحتين فورًا، والباقي بالخلفية
       مع زر «تحميل المزيد» حين يتوقف التحميل التلقائي. */
    var MAX_ROUNDS = 4;
    var seenIds = {};
    function merge(list) { return mergeDocuments(state.items, seenIds, list); }
    /* دفعة واحدة من الأرشيف؛ `auto` يحدّد كم دفعة تُجلب تلقائيًا قبل زر «تحميل المزيد». */
    function loadLive(before, auto) {
      var rounds = 0;
      /* مواضع هذه السلسلة وحدها: الموضع يتقدّم دائمًا، والتكرار يعني نهاية الأرشيف. */
      var chainCursors = {};
      function round(cursor) {
        rounds += 1;
        var url = '/api/telegram-documents?pages=2' + (cursor ? '&before=' + encodeURIComponent(cursor) : '');
        return fetch(url, { headers: { Accept: 'application/json' } })
          .then(function (response) { return response.ok ? response.json() : null; })
          .then(function (data) {
            if (!data || data.ok !== true || !Array.isArray(data.items)) {
              state.failed = true; state.loading = false; state.more = false; render(); return;
            }
            merge(normalizeApiIndex(data));
            state.failed = false;
            state.next = data.next || {};
            var moreCursor = data.more ? nextCursor(data.next, chainCursors) : '';
            state.more = !!moreCursor;
            state.loading = !!(moreCursor && rounds < (auto ? MAX_ROUNDS : 1));
            render();
            if (state.loading) return round(moreCursor);
          })
          .catch(function () { state.failed = true; state.loading = false; state.more = false; render(); });
      }
      return round(before || '');
    }

    fetch('/v3/documents-synonyms.json', { headers: { Accept: 'application/json' } })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) { setSynonyms(data && data.groups); renderSuggestions(); })
      .catch(function () { renderSuggestions(); });

    if (retryButton) retryButton.addEventListener('click', function () {
      if (state.loading || !state.failed) return;
      state.loading = true;
      state.failed = false;
      render();
      loadLive('', true);
    });

    render();
    readCurated().then(function (curated) {
      merge(curated);
      if (state.items.length) render();
      return loadLive('', true);
    });

    window.HaressDocumentsApply = function (query) { state.externalQuery = String(query || ''); render(); };
    return state;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
  }

  return {
    TYPE_LABELS: TYPE_LABELS,
    documentPhase: documentPhase,
    safeUrl: safeUrl,
    normalizeItem: normalizeItem,
    normalizeIndex: normalizeIndex,
    normalizeApiItem: normalizeApiItem,
    normalizeApiIndex: normalizeApiIndex,
    collectionsOf: collectionsOf,
    mergeDocuments: mergeDocuments,
    cursorParam: cursorParam,
    nextCursor: nextCursor,
    setSynonyms: setSynonyms,
    synonymGroups: synonymGroups,
    expandQuery: expandQuery,
    visible: visible,
    zoomStep: zoomStep,
    stepIndex: stepIndex,
    zoomLabel: zoomLabel
  };
});
