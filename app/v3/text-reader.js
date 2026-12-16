(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var id = (params.get('book') || '').replace(/[^a-z0-9-]/g, '');
  var $ = function (x) { return document.getElementById(x); };
  var meta = null;
  var chunk = 0;
  var pending = 0;
  var requestId = 0;
  var status = $('trStatus');
  var bookmark = $('trBookmark');
  var bookmarkKey = 'haress-reader-marks:' + id;
  var progressKey = 'haress-reader-progress:' + id;
  var sizeKey = 'haress-reader-size';
  var themeKey = 'haress-reader-theme';
  var marks = [];

  function read(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (error) { return false; }
  }
  function partUrl(part) { return '?book=' + encodeURIComponent(id) + '&c=' + part; }
  function refreshMarks() {
    var marked = marks.indexOf(chunk) >= 0;
    bookmark.setAttribute('aria-pressed', String(marked));
    bookmark.textContent = marked ? 'إزالة العلامة' : 'حفظ علامة';
    $('trMarksEmpty').hidden = marks.length > 0;
    var list = $('trMarks');
    list.replaceChildren();
    marks.forEach(function (part) {
      var row = document.createElement('li');
      var link = document.createElement('a');
      link.href = partUrl(part);
      link.textContent = 'الجزء ' + part.toLocaleString('ar');
      link.addEventListener('click', function (event) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(part, true);
      });
      row.appendChild(link);
      list.appendChild(row);
    });
  }

  var sizes = ['small', 'normal', 'large', 'largest'];
  var size = Math.max(0, sizes.indexOf(read(sizeKey) || 'normal'));
  var theme = read(themeKey) || read('haress-v3-theme-ms') ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  function applyPreferences() {
    document.documentElement.dataset.readerSize = sizes[size];
    document.documentElement.dataset.readerTheme = theme;
    $('trSmaller').disabled = size === 0;
    $('trLarger').disabled = size === sizes.length - 1;
    $('trTheme').setAttribute('aria-pressed', String(theme === 'dark'));
  }
  $('trSmaller').addEventListener('click', function () { size--; save(sizeKey, sizes[size]); applyPreferences(); });
  $('trLarger').addEventListener('click', function () { size++; save(sizeKey, sizes[size]); applyPreferences(); });
  $('trTheme').addEventListener('click', function () {
    theme = theme === 'dark' ? 'light' : 'dark';
    save(themeKey, theme);
    applyPreferences();
  });
  applyPreferences();
  bookmark.addEventListener('click', function () {
    if (!chunk || pending) return;
    var updated = marks.indexOf(chunk) >= 0 ? marks.filter(function (part) { return part !== chunk; }) :
      marks.concat(chunk).sort(function (a, b) { return a - b; });
    if (!save(bookmarkKey, JSON.stringify(updated))) {
      status.textContent = 'تعذّر حفظ العلامة في هذا المتصفح.';
      return;
    }
    marks = updated;
    refreshMarks();
    status.textContent = marks.includes(chunk) ? 'حُفظت العلامة.' : 'أُزيلت العلامة.';
  });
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
  function updateNavigation() {
    ['trPrev', 'trPrev2'].forEach(function (b) { $(b).disabled = Boolean(pending) || chunk <= 1; });
    ['trNext', 'trNext2'].forEach(function (b) { $(b).disabled = Boolean(pending) || !chunk || chunk >= meta.chunks; });
    bookmark.disabled = Boolean(pending) || !chunk;
  }
  function go(n, focusText) {
    n = Math.min(Math.max(1, parseInt(n, 10) || 1), meta.chunks);
    var request = ++requestId;
    pending = n;
    updateNavigation();
    $('trRetry').hidden = true;
    $('trText').setAttribute('aria-busy', 'true');
    status.textContent = 'جارٍ تحميل الجزء…';
    get('/v3/texts/' + id + '/' + n + '.json').then(function (blocks) {
      if (request !== requestId) return;
      render(blocks);
      chunk = n;
      $('trJump').value = String(n);
      history.replaceState(null, '', partUrl(n));
      save(progressKey, String(n));
      refreshMarks();
      status.textContent = '';
      if (focusText) $('trText').focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }).catch(function () {
      if (request !== requestId) return;
      $('trJump').value = String(chunk || n);
      var retry = $('trRetry');
      retry.hidden = false;
      retry.onclick = function () { go(n, focusText); };
      status.textContent = 'تعذّر تحميل هذا الجزء. حاول مرة أخرى.';
    }).finally(function () {
      if (request !== requestId) return;
      pending = 0;
      $('trText').removeAttribute('aria-busy');
      updateNavigation();
    });
  }
  if (!id) { fail('لم يُحدد كتاب.'); return; }
  get('/v3/texts/' + id + '/meta.json').then(function (m) {
    if (!Number.isInteger(m.chunks) || m.chunks < 1) throw new Error('Missing book parts');
    meta = m;
    try {
      var stored = JSON.parse(read(bookmarkKey));
      if (Array.isArray(stored)) marks = Array.from(new Set(stored.filter(function (part) {
        return Number.isInteger(part) && part >= 1 && part <= m.chunks;
      }))).sort(function (a, b) { return a - b; });
    } catch (error) { /* A damaged bookmark list is treated as empty. */ }
    refreshMarks();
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
      a.href = partUrl(t.c);
      a.textContent = t.t;
      a.addEventListener('click', function (event) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(t.c, true);
        if (!window.matchMedia('(min-width: 850px)').matches) $('trTocBox').open = false;
      });
      li.appendChild(a); toc.appendChild(li);
    });
    if (!m.toc || !m.toc.length) $('trTocBox').hidden = true;
    else if (window.matchMedia('(min-width: 850px)').matches) $('trTocBox').open = true;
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
    go(params.get('c') || read(progressKey) || 1);
  }).catch(function () { fail('هذا الكتاب غير موجود في المكتبة.'); });
})();
