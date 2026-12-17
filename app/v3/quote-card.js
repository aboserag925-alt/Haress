/* «الموقف»: نصٌّ حرفيّ + قائله + الكتاب + موضعه (الجزء/الصفحة أو موضع في النص).
   الصفحة المطبوعة تُعرض فقط إن كانت موجودة فعلًا في نسخة المصدر (علامة [0, "ج:ص"]
   في أجزاء القارئ، من OpenITI)؛ وإلا يُقال «موضع في النص» ولا يُختلق رقم صفحة.
   ولا يُنسب قولٌ لعالِم بلا نصٍّ حرفيّ وقائلٍ وكتابٍ وموضع: الناقص يبقى «مسودة».
   يعمل في المتصفح (window.HaressQuoteCard) وفي اختبارات node (module.exports). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressQuoteCard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var NO_PAGE = 'موضع في النص';
  var DRAFT_LABEL = 'مسودة';
  var PAGE_NOTE = 'الصفحة كما في نسخة المصدر داخل المكتبة.';
  var TEXT_NOTE = 'نصّ المكتبة الرقمي بلا ترقيم صفحات مطبوعة؛ الموضع بالجزء وموضع المقطع.';

  function clean(value) {
    return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function arDigits(value) {
    return String(value).replace(/[0-9]/g, function (digit) { return '٠١٢٣٤٥٦٧٨٩'.charAt(Number(digit)); });
  }

  /* علامة الصفحة: "ج:ص" من أجزاء القارئ، أو {volume, page} جاهزة. صفر أو غياب = بلا صفحة. */
  function pageParts(value) {
    if (value === null || value === undefined || value === '') return null;
    var volume = 0;
    var page = 0;
    if (typeof value === 'object') {
      volume = Number(value.volume);
      page = Number(value.page);
    } else {
      var parts = String(value).split(':');
      if (parts.length !== 2) return null;
      volume = Number(parts[0]);
      page = Number(parts[1]);
    }
    if (!Number.isFinite(page) || page <= 0) return null;
    if (!Number.isFinite(volume) || volume < 0) volume = 0;
    return { volume: Math.round(volume), page: Math.round(page) };
  }

  /* «ج ١ / ص ٦»، أو «ص ٦» في كتاب بلا أجزاء (علامة الجزء صفر)، أو فراغ بلا صفحة. */
  function formatPage(value) {
    var parts = pageParts(value);
    if (!parts) return '';
    if (parts.volume > 0) return 'ج ' + arDigits(parts.volume) + ' / ص ' + arDigits(parts.page);
    return 'ص ' + arDigits(parts.page);
  }

  /* الموضع المعروض: صفحة مطبوعة إن وُجدت، وإلا «موضع في النص» مع تفصيل الجزء والمقطع. */
  function position(input) {
    var raw = input || {};
    var pageValue = raw.page !== undefined && raw.page !== '' && raw.page !== null ? raw.page : raw.marker;
    /* بحث المكتبة يمرّر العلامة مُنسَّقة سلفًا («ج ١ / ص ٦» أو «ص ٦») من pageLabel. */
    var formatted = typeof pageValue === 'string' ? pageValue.trim() : '';
    if (formatted && /^(?:ج\s|ص\s)/.test(formatted)) {
      return { kind: 'page', label: formatted, detail: '', note: PAGE_NOTE, source: 'printed' };
    }
    /* رقم صفحة وحده (من اللوحة أو الـAPI) يُقرأ مع الجزء؛ و"ج:ص" يُقرأ كما هو. */
    if (typeof pageValue === 'number' || /^\s*\d+\s*$/.test(String(pageValue || ''))) {
      pageValue = { volume: Number(raw.volume) || 0, page: Number(pageValue) };
    }
    var label = formatPage(pageValue);
    if (label) return { kind: 'page', label: label, detail: '', note: PAGE_NOTE, source: 'printed' };
    var bits = [];
    var chunk = Number(raw.chunk);
    if (Number.isFinite(chunk) && chunk > 0) bits.push('الجزء ' + arDigits(Math.round(chunk)) + ' من نصّ القارئ');
    var segment = Number(raw.segment);
    if (Number.isFinite(segment) && segment > 0) bits.push('المقطع ' + arDigits(Math.round(segment)));
    var offset = Number(raw.offset);
    if (Number.isFinite(offset) && offset > 0) bits.push('عند الحرف ' + arDigits(Math.round(offset)));
    return { kind: 'text', label: NO_PAGE, detail: bits.join('، '), note: TEXT_NOTE, source: 'text' };
  }

  /* قول واحد: لا يُعتبر موثّقًا إلا بنصٍّ حرفيّ وقائلٍ وكتابٍ وموضع (صفحة أو جزء/مقطع). */
  function isQuote(value) {
    return Boolean(value && typeof value === 'object' && value.position && typeof value.position === 'object' &&
      (value.position.kind === 'page' || value.position.kind === 'text') && Array.isArray(value.missing));
  }

  function quote(raw) {
    if (isQuote(raw)) return raw;
    var input = raw || {};
    var text = clean(input.text);
    var speaker = clean(input.speaker);
    var book = clean(input.book);
    var pos = position(input);
    var missing = [];
    if (!text) missing.push('text');
    if (!speaker) missing.push('speaker');
    if (!book) missing.push('book');
    if (pos.kind === 'text' && !pos.detail) missing.push('position');
    return {
      text: text,
      speaker: speaker,
      book: book,
      position: pos,
      url: clean(input.url),
      excerpt: Boolean(input.excerpt || input.clipped),
      draft: missing.length > 0,
      missing: missing
    };
  }

  /* «قال البخاري في «صحيح البخاري»» — بلا صيغة تنسب ما لم يُنسب. */
  function attribution(value) {
    var item = isQuote(value) ? value : quote(value);
    if (!item.speaker) return '';
    if (!item.book) return 'قال ' + item.speaker;
    return 'قال ' + item.speaker + ' في «' + item.book + '»';
  }

  /* سطر كامل للمشاركة أو الاختبار: القول ومن نسبته وموضعه. */
  function summary(value) {
    var item = quote(value);
    var who = attribution(item);
    var where = item.position.kind === 'page' ? item.position.label : [item.position.label, item.position.detail].filter(Boolean).join(': ');
    return [who, where].filter(Boolean).join(' — ');
  }

  /* قائمة الأقوال كما تُخزَّن أو تُقرأ من الـAPI: شكل واحد، ولا حقل زائد. */
  function normalizeList(value) {
    var rows = Array.isArray(value) ? value : [];
    return rows.map(function (row) { return quote(row); }).filter(function (item) { return item.text; });
  }

  /* من نتيجة بحث داخل نصّ كتاب إلى موقف: القائل مؤلف الكتاب، والكتاب عنوانه. */
  function fromSearchHit(hit, extra) {
    var input = hit || {};
    var more = extra || {};
    return quote({
      text: input.text,
      speaker: more.speaker !== undefined ? more.speaker : input.author,
      book: more.book !== undefined ? more.book : input.title,
      page: input.page,
      chunk: input.chunk,
      offset: input.offset,
      segment: input.segment,
      url: input.url,
      excerpt: input.excerpt || input.clipped
    });
  }

  /* بطاقة الموقف في الصفحة. تُبنى بجافاسكربت فقط؛ في node تُعيد null. */
  function render(value, options) {
    if (typeof document === 'undefined') return null;
    var item = quote(value);
    var opts = options || {};
    var card = document.createElement('figure');
    card.className = 'quote-card' + (item.draft ? ' is-draft' : '');
    card.setAttribute('data-quote', item.draft ? 'draft' : 'sourced');

    var text = document.createElement('blockquote');
    text.className = 'quote-text';
    if (Array.isArray(opts.segments) && opts.segments.length) {
      opts.segments.forEach(function (part) {
        if (part && part.hit) {
          var mark = document.createElement('mark');
          mark.textContent = part.text;
          text.appendChild(mark);
        } else {
          text.appendChild(document.createTextNode(part && part.text ? part.text : ''));
        }
      });
    } else {
      text.textContent = item.text;
    }
    card.appendChild(text);

    var caption = document.createElement('figcaption');
    caption.className = 'quote-source';
    var who = document.createElement('span');
    who.className = 'quote-speaker';
    who.textContent = attribution(item) || 'بلا قائل مذكور';
    caption.appendChild(who);

    var where = document.createElement('span');
    where.className = 'quote-position is-' + item.position.kind;
    where.textContent = item.position.kind === 'page'
      ? item.position.label
      : [item.position.label, item.position.detail].filter(Boolean).join(': ');
    if (item.position.note) where.title = item.position.note;
    caption.appendChild(where);

    if (item.url) {
      var link = document.createElement('a');
      link.className = 'quote-open';
      link.href = item.url;
      link.textContent = item.position.kind === 'page' ? 'افتح الموضع' : 'افتح في القارئ';
      caption.appendChild(link);
    }
    card.appendChild(caption);

    if (item.draft) {
      var badge = document.createElement('p');
      badge.className = 'quote-draft';
      badge.textContent = DRAFT_LABEL + ': ' + missingLabel(item.missing) + '، فلا يُنسب هذا النصّ لأحد.';
      card.appendChild(badge);
    }
    return card;
  }

  function missingLabel(missing) {
    var names = { text: 'النص الحرفي', speaker: 'القائل', book: 'الكتاب', position: 'الموضع' };
    var list = Array.isArray(missing) ? missing : [];
    return list.map(function (key) { return names[key] || key; }).join(' و');
  }

  return {
    NO_PAGE: NO_PAGE,
    DRAFT_LABEL: DRAFT_LABEL,
    PAGE_NOTE: PAGE_NOTE,
    TEXT_NOTE: TEXT_NOTE,
    pageParts: pageParts,
    formatPage: formatPage,
    position: position,
    quote: quote,
    attribution: attribution,
    summary: summary,
    normalizeList: normalizeList,
    fromSearchHit: fromSearchHit,
    missingLabel: missingLabel,
    render: render
  };
});
