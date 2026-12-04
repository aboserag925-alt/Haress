(function () {
  'use strict';
  var section = document.getElementById('textBooksSection');
  var host = document.getElementById('textBookItems');
  var shiaSection = document.getElementById('shiaBooksSection');
  var shiaHost = document.getElementById('shiaBookItems');
  if (!section || !host) return;
  // Lists only what the build actually produced (/v3/texts/index.json). No file, no section.
  function card(b) {
    var el = document.createElement('article'); el.className = 'v3-library-entry';
    var h = document.createElement('h3'); h.textContent = b.title;
    var m = document.createElement('p'); m.className = 'library-card-meta';
    m.textContent = [b.author, b.died_ah ? 'ت ' + b.died_ah + 'هـ' : '', b.subject].filter(Boolean).join(' · ');
    var a = document.createElement('a'); a.className = 'gold-action'; a.href = '/v3/text-reader.html?book=' + encodeURIComponent(b.id); a.textContent = 'اقرأ الكتاب';
    el.appendChild(h); el.appendChild(m); el.appendChild(a);
    return el;
  }
  fetch('/v3/texts/index.json', { headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      var books = data && Array.isArray(data.books) ? data.books.filter(function (b) { return /^[a-z0-9-]+$/.test(String(b.id || '')) && b.title && b.chunks > 0; }) : [];
      if (!books.length) return;
      var order = data && Array.isArray(data.sections) ? data.sections : [];
      var labels = {};
      order.forEach(function (s) { if (s && s.id) labels[s.id] = s.title; });
      // «shia» has its own labelled section, kept apart from the rest of the library.
      var shia = books.filter(function (b) { return b.section === 'shia'; });
      var rest = books.filter(function (b) { return b.section !== 'shia'; });
      var seen = {};
      var groups = [];
      rest.forEach(function (b) { var id = String(b.section || 'salaf'); if (!seen[id]) { seen[id] = true; groups.push(id); } });
      groups.sort(function (a, b) { var ia = order.map(function (s) { return s.id; }).indexOf(a); var ib = order.map(function (s) { return s.id; }).indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
      groups.forEach(function (id) {
        if (labels[id]) { var h = document.createElement('h4'); h.className = 'text-books-group'; h.textContent = labels[id]; host.appendChild(h); }
        var grid = document.createElement('div'); grid.className = 'editorial-library';
        rest.filter(function (b) { return String(b.section || 'salaf') === id; }).forEach(function (b) { grid.appendChild(card(b)); });
        host.appendChild(grid);
      });
      section.hidden = false;
      if (shia.length && shiaSection && shiaHost) {
        shia.forEach(function (b) { shiaHost.appendChild(card(b)); });
        shiaSection.hidden = false;
      }
    })
    .catch(function () { /* sections stay hidden */ });
})();
