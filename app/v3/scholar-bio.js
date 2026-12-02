/* ترجمة الشيخ: يعرض محتوى scholar-bio.json في صفحة /v3/scholar.html.
   لا يكتب أي معلومة من عنده؛ كل نص يأتي من الملف، والأقسام الفارغة تُخفى تلقائيًا. */
(function () {
  'use strict';
  var DATA_URL = './scholar-bio.json';
  var BLOCK_ORDER = ['birth', 'teachers', 'specialty', 'certificates', 'ijazat', 'dawah', 'works'];
  var FALLBACK_NAME = 'الدكتور خالد نجم الدين';
  var DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

  function text(value) { return typeof value === 'string' ? value.trim() : ''; }
  function arabicNumber(n) {
    return String(n).split('').map(function (d) { return DIGITS[Number(d)] || d; }).join('');
  }
  function cleanLines(list) {
    if (!Array.isArray(list)) return [];
    return list.map(text).filter(function (v) { return v !== ''; });
  }
  function cleanFacts(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (fact) {
      if (!fact || typeof fact !== 'object') return null;
      var label = text(fact.label);
      var value = text(fact.value);
      if (!label || !value) return null;
      return { label: label, value: value };
    }).filter(Boolean);
  }
  function cleanBlock(block) {
    if (!block || typeof block !== 'object') return null;
    var id = text(block.id);
    var title = text(block.title);
    if (!id || !title) return null;
    return {
      id: id,
      title: title,
      subtitle: text(block.subtitle),
      paragraphs: cleanLines(block.paragraphs),
      items: cleanLines(block.items),
      facts: cleanFacts(block.facts)
    };
  }
  function hasContent(block) {
    return Boolean(block) && (block.paragraphs.length > 0 || block.items.length > 0 || block.facts.length > 0);
  }
  function orderOf(id) {
    var i = BLOCK_ORDER.indexOf(id);
    return i === -1 ? BLOCK_ORDER.length : i;
  }
  function normalize(data) {
    var src = (data && typeof data === 'object') ? data : {};
    var identity = (src.identity && typeof src.identity === 'object') ? src.identity : {};
    var blocks = (Array.isArray(src.blocks) ? src.blocks : [])
      .map(function (block, index) { return { block: cleanBlock(block), index: index }; })
      .filter(function (entry) { return hasContent(entry.block); })
      .sort(function (a, b) { return (orderOf(a.block.id) - orderOf(b.block.id)) || (a.index - b.index); })
      .map(function (entry) { return entry.block; });
    return {
      identity: {
        name: text(identity.name) || text(identity.displayName) || FALLBACK_NAME,
        title: text(identity.title),
        headline: text(identity.headline)
      },
      updatedAt: text(src.updatedAt),
      blocks: blocks,
      hasContent: blocks.length > 0
    };
  }

  function el(doc, tag, className, content) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (content) node.textContent = content;
    return node;
  }
  function renderBlock(doc, block, index) {
    var headingId = 'bio-' + block.id + '-title';
    var section = el(doc, 'section', 'bio-block');
    section.id = 'bio-' + block.id;
    section.setAttribute('aria-labelledby', headingId);
    var head = el(doc, 'header', 'bio-block-head');
    head.appendChild(el(doc, 'span', 'bio-block-num', arabicNumber(index + 1)));
    var heading = el(doc, 'h2', 'bio-block-title', block.title);
    heading.id = headingId;
    head.appendChild(heading);
    section.appendChild(head);
    if (block.subtitle) section.appendChild(el(doc, 'p', 'bio-block-sub', block.subtitle));
    block.paragraphs.forEach(function (paragraph) {
      section.appendChild(el(doc, 'p', 'bio-text', paragraph));
    });
    if (block.facts.length) {
      var facts = el(doc, 'dl', 'bio-facts');
      block.facts.forEach(function (fact) {
        facts.appendChild(el(doc, 'dt', null, fact.label));
        facts.appendChild(el(doc, 'dd', null, fact.value));
      });
      section.appendChild(facts);
    }
    if (block.items.length) {
      var list = el(doc, 'ul', 'bio-list');
      block.items.forEach(function (item) { list.appendChild(el(doc, 'li', null, item)); });
      section.appendChild(list);
    }
    return section;
  }
  function renderToc(doc, nav, blocks) {
    nav.textContent = '';
    nav.appendChild(el(doc, 'span', 'bio-toc-label', 'المحتويات'));
    blocks.forEach(function (block) {
      var link = el(doc, 'a', null, block.title);
      link.href = '#bio-' + block.id;
      nav.appendChild(link);
    });
    nav.hidden = false;
  }
  function show(doc, model) {
    var nameEl = doc.getElementById('bioName');
    var titleEl = doc.getElementById('bioTitle');
    var headlineEl = doc.getElementById('bioHeadline');
    var updatedEl = doc.getElementById('bioUpdated');
    var statusEl = doc.getElementById('bioStatus');
    var emptyEl = doc.getElementById('bioEmpty');
    var tocEl = doc.getElementById('bioToc');
    var host = doc.getElementById('bioBlocks');
    if (!host) return;
    if (nameEl) nameEl.textContent = model.identity.name;
    if (titleEl) {
      titleEl.textContent = model.identity.title;
      titleEl.hidden = model.identity.title === '';
    }
    if (headlineEl) {
      headlineEl.textContent = model.identity.headline;
      headlineEl.hidden = model.identity.headline === '';
    }
    if (updatedEl) {
      updatedEl.textContent = model.updatedAt ? 'آخر تحديث: ' + model.updatedAt : '';
      updatedEl.hidden = model.updatedAt === '';
    }
    if (statusEl) statusEl.hidden = true;
    host.textContent = '';
    if (!model.hasContent) {
      if (emptyEl) emptyEl.hidden = false;
      if (tocEl) tocEl.hidden = true;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    model.blocks.forEach(function (block, index) {
      host.appendChild(renderBlock(doc, block, index));
    });
    if (tocEl) renderToc(doc, tocEl, model.blocks);
  }
  function fail(doc) {
    var statusEl = doc.getElementById('bioStatus');
    if (!statusEl) return;
    statusEl.hidden = false;
    statusEl.className = 'status error';
    statusEl.textContent = 'تعذّر تحميل الترجمة الآن. حدّث الصفحة للمحاولة مرة أخرى.';
  }
  function init(doc, win) {
    var docRef = doc || (typeof document !== 'undefined' ? document : null);
    if (!docRef) return;
    var winRef = win || (typeof window !== 'undefined' ? window : null);
    var fetcher = winRef && typeof winRef.fetch === 'function' ? winRef.fetch.bind(winRef) : null;
    if (!fetcher) { fail(docRef); return; }
    fetcher(DATA_URL, { credentials: 'omit', headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('http ' + response.status);
        return response.json();
      })
      .then(function (data) { show(docRef, normalize(data)); })
      .catch(function () { fail(docRef); });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); });
    else init();
  }
  if (typeof module !== 'undefined') {
    module.exports = { normalize: normalize, init: init, BLOCK_ORDER: BLOCK_ORDER, DATA_URL: DATA_URL };
  }
})();
