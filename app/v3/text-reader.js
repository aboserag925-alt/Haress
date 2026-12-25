(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  /* عنوان الصفحة نفسها: /book/<slug>/<page>?q=… — والقراءة المباشرة تبقى ?book=&c=. */
  var bookPath = /^\/book\/([a-z0-9-]{1,80})\/([0-9]{1,4}[:\-][0-9]{1,5})\/?$/i.exec(location.pathname);
  var id = (bookPath ? bookPath[1] : (params.get('book') || '')).replace(/[^a-z0-9-]/g, '');
  var chunk = Math.max(1, parseInt(params.get('c') || '1', 10) || 1);
  /* صفحة نسخة المصدر «ج:ص»: تفتح الجزء الذي يحملها وتُبرز موضعها. */
  var page = (bookPath ? bookPath[2].replace('-', ':') : (params.get('p') || '')).replace(/[^0-9:-]/g, '');
  var query = (params.get('q') || '').slice(0, 120).trim();
  var $ = function (x) { return document.getElementById(x); };
  var meta = null;
  var pageChunk = null;
  function get(url) { return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); }); }
  function fail(msg) { $('trTitle').textContent = 'الكتاب غير متاح'; $('trStatus').textContent = msg; }

  /* رقم الصفحة كما في نسخة المصدر: «ج ١ / ص ٣٥» أو «ص ٣٥» لكتاب بلا أجزاء. */
  function pageLabel(marker) {
    var parts = String(marker || '').split(':');
    if (parts.length !== 2) return '';
    var volume = Number(parts[0]);
    var number = Number(parts[1]);
    if (!(number > 0)) return '';
    return volume > 0 ? 'ج ' + volume + ' / ص ' + number : 'ص ' + number;
  }

  /* ── التظليل: على النصّ لا على صورة ───────────────────────────────── */

  /* نطاقات الكلمة داخل عقدة نصّ واحدة، بمحرّك المكتبة نفسه (نفس التطبيع والصور). */
  function nodeRanges(node, value) {
    var engine = window.HaressLibrarySearch;
    if (!engine || !value) return [];
    var parts = engine.segments(node.textContent || '', value);
    var ranges = [];
    var at = 0;
    parts.forEach(function (part) {
      if (part.hit && part.text) {
        var range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + part.text.length);
        ranges.push(range);
      }
      at += part.text.length;
    });
    return ranges;
  }

  /* المتصفحات التي لا تعرف CSS Custom Highlight API: تُلفّ المطابقة في <mark>. */
  function markNode(node, value) {
    var engine = window.HaressLibrarySearch;
    if (!engine || !value) return;
    var parts = engine.segments(node.textContent || '', value);
    if (!parts.some(function (part) { return part.hit; })) return;
    var fragment = document.createDocumentFragment();
    parts.forEach(function (part) {
      if (part.hit) {
        var mark = document.createElement('mark');
        mark.className = 'tr-hit';
        mark.textContent = part.text;
        fragment.appendChild(mark);
      } else {
        fragment.appendChild(document.createTextNode(part.text));
      }
    });
    node.parentNode.replaceChild(fragment, node);
  }

  function highlight(host) {
    if (!query) return;
    var nodes = [];
    var walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null);
    var node = walker.nextNode();
    while (node) { if ((node.nodeValue || '').trim()) nodes.push(node); node = walker.nextNode(); }
    var supported = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function';
    if (!supported) { nodes.forEach(function (entry) { markNode(entry, query); }); return; }
    var ranges = [];
    nodes.forEach(function (entry) { ranges = ranges.concat(nodeRanges(entry, query)); });
    if (!ranges.length) return;
    CSS.highlights.set('haress-search', new Highlight(...ranges));
  }

  /* موضع الصفحة المطلوبة: يُبرز علامتها في النصّ ويُمرّرها إلى الأعلى. */
  function scrollToPage(host) {
    if (!page) return;
    var wanted = pageLabel(page);
    var markers = host.querySelectorAll('.tr-page');
    for (var i = 0; i < markers.length; i += 1) {
      if (markers[i].textContent.trim() === wanted) {
        markers[i].classList.add('is-target');
        markers[i].scrollIntoView({ block: 'center' });
        return;
      }
    }
  }

  function render(blocks) {
    var host = $('trText'); host.textContent = '';
    blocks.forEach(function (b) {
      var type = b[0], text = String(b[1]);
      if (type === 0) {
        var parts = text.split(':');
        if (Number(parts[1]) > 0) { var pg = document.createElement('span'); pg.className = 'tr-page'; pg.textContent = 'ج ' + parts[0] + ' / ص ' + parts[1]; host.appendChild(pg); }
      } else if (type === 1) {
        if (/^[\d\s\-–.]+$/.test(text)) { var n = document.createElement('span'); n.className = 'tr-num'; n.textContent = text.replace(/[\s\-–]+$/, ''); host.appendChild(n); }
        else { var h = document.createElement('h2'); h.textContent = text; host.appendChild(h); }
      } else {
        var p = document.createElement('p'); p.textContent = text; host.appendChild(p);
      }
    });
    highlight(host);
    /* بعد أن يُحسب التخطيط: التمرير قبل ذلك يهبط في موضع غير موضع الصفحة. */
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { scrollToPage(host); });
    else scrollToPage(host);
  }

  function go(n) {
    n = Math.min(Math.max(1, n), meta.chunks); chunk = n;
    $('trStatus').textContent = 'جارٍ تحميل الجزء…';
    get('/v3/texts/' + id + '/' + n + '.json').then(function (blocks) {
      render(blocks); $('trStatus').textContent = '';
      $('trJump').value = String(n);
      ['trPrev', 'trPrev2'].forEach(function (b) { $(b).disabled = n <= 1; });
      ['trNext', 'trNext2'].forEach(function (b) { $(b).disabled = n >= meta.chunks; });
      /* بعد الانتقال بين الأجزاء يصبح العنوان هو القارئ نفسه، لا صفحة واحدة بعينها. */
      if (bookPath || !page) {
        history.replaceState(null, '', '/v3/text-reader?book=' + id + '&c=' + n + (query ? '&q=' + encodeURIComponent(query) : ''));
      }
      if (!page) window.scrollTo(0, 0);
    }).catch(function () { $('trStatus').textContent = 'تعذر تحميل هذا الجزء. حاول مرة أخرى.'; });
  }

  if (!id) { fail('لم يُحدد كتاب.'); return; }
  /* رابط الصفحة /book/<slug>/<page> يحمل الصفحة بلا رقم الجزء: نقرأ خريطة الصفحات مرة واحدة. */
  var startAt = Promise.resolve(chunk);
  if (page && !params.get('c')) {
    startAt = get('/v3/texts/search/pages/' + id + '.json')
      .then(function (map) { return map && Number(map[page]) > 0 ? Number(map[page]) : 1; })
      .catch(function () { return 1; });
  }
  startAt.then(function (resolved) {
    chunk = resolved;
    return get('/v3/texts/' + id + '/meta.json');
  }).then(function (m) {
    meta = m;
    document.title = m.title + ' · استراحة أهل الأثر';
    $('trTitle').textContent = m.title;
    $('trMeta').textContent = m.author + (m.edition ? ' — ' + m.edition : '');
    var sel = $('trJump');
    for (var i = 1; i <= m.chunks; i++) { var o = document.createElement('option'); o.value = String(i); o.textContent = i + ' من ' + m.chunks; sel.appendChild(o); }
    sel.addEventListener('change', function () { go(parseInt(sel.value, 10)); });
    ['trPrev', 'trPrev2'].forEach(function (b) { $(b).addEventListener('click', function () { go(chunk - 1); }); });
    ['trNext', 'trNext2'].forEach(function (b) { $(b).addEventListener('click', function () { go(chunk + 1); }); });
    var toc = $('trToc');
    (m.toc || []).forEach(function (t) {
      var li = document.createElement('li'), a = document.createElement('a');
      a.textContent = t.t; a.addEventListener('click', function () { go(t.c); $('trTocBox').open = false; });
      li.appendChild(a); toc.appendChild(li);
    });
    if (!m.toc || !m.toc.length) $('trTocBox').hidden = true;
    var src = $('trSource');
    src.textContent = (typeof document !== 'undefined' && document.documentElement.getAttribute('data-haress-reader') === 'true'
      ? 'النص من مشروع OpenITI (مأخوذ من المكتبة الشاملة)، ويُعرض هنا للقراءة والتعلم. '
      : 'النص من مشروع OpenITI (مأخوذ من المكتبة الشاملة)، ويُعرض هنا للقراءة والتعلم. هذه المكتبة مجانية ومنفصلة عن الأقسام المدفوعة. ');
    var a = document.createElement('a'); a.href = m.source_uri; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'ملف المصدر ↗';
    src.appendChild(a);
    if (/^https:\/\//i.test(String(m.official_url || ''))) {
      var printed = document.createElement('a'); printed.href = m.official_url; printed.target = '_blank'; printed.rel = 'noopener noreferrer'; printed.textContent = 'النسخة المطبوعة ↗';
      src.appendChild(document.createTextNode(' · '));
      src.appendChild(printed);
    }
    go(chunk);
  }).catch(function () { fail('هذا الكتاب غير موجود في المكتبة.'); });
})();
