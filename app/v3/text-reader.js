(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var id = (params.get('book') || '').replace(/[^a-z0-9-]/g, '');
  var chunk = Math.max(1, parseInt(params.get('c') || '1', 10) || 1);
  var $ = function (x) { return document.getElementById(x); };
  var meta = null;
  function get(url) { return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); }); }
  function fail(msg) { $('trTitle').textContent = 'الكتاب غير متاح'; $('trStatus').textContent = msg; }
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
  }
  function go(n) {
    n = Math.min(Math.max(1, n), meta.chunks); chunk = n;
    $('trStatus').textContent = 'جارٍ تحميل الجزء…';
    get('/v3/texts/' + id + '/' + n + '.json').then(function (blocks) {
      render(blocks); $('trStatus').textContent = '';
      $('trJump').value = String(n);
      ['trPrev', 'trPrev2'].forEach(function (b) { $(b).disabled = n <= 1; });
      ['trNext', 'trNext2'].forEach(function (b) { $(b).disabled = n >= meta.chunks; });
      history.replaceState(null, '', '?book=' + id + '&c=' + n);
      window.scrollTo(0, 0);
    }).catch(function () { $('trStatus').textContent = 'تعذر تحميل هذا الجزء. حاول مرة أخرى.'; });
  }
  if (!id) { fail('لم يُحدد كتاب.'); return; }
  get('/v3/texts/' + id + '/meta.json').then(function (m) {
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
