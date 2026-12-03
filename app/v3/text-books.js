(function () {
  'use strict';
  var section = document.getElementById('textBooksSection');
  var host = document.getElementById('textBookItems');
  if (!section || !host) return;
  // Lists only what the build actually produced (/v3/texts/index.json). No file, no section.
  fetch('/v3/texts/index.json', { headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      var books = data && Array.isArray(data.books) ? data.books.filter(function (b) { return /^[a-z0-9-]+$/.test(String(b.id || '')) && b.title && b.chunks > 0; }) : [];
      if (!books.length) return;
      books.forEach(function (b) {
        var card = document.createElement('article'); card.className = 'v3-library-entry';
        var h = document.createElement('h3'); h.textContent = b.title;
        var m = document.createElement('p'); m.className = 'library-card-meta';
        m.textContent = [b.author, b.died_ah ? 'ت ' + b.died_ah + 'هـ' : '', b.subject].filter(Boolean).join(' · ');
        var a = document.createElement('a'); a.className = 'gold-action'; a.href = '/v3/text-reader.html?book=' + encodeURIComponent(b.id); a.textContent = 'اقرأ الكتاب';
        card.appendChild(h); card.appendChild(m); card.appendChild(a); host.appendChild(card);
      });
      section.hidden = false;
    })
    .catch(function () { /* section stays hidden */ });
})();
