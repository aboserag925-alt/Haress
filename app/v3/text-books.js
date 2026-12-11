(function () {
  'use strict';
  var section = document.getElementById('textBooksSection');
  var host = document.getElementById('textBookItems');
  if (!section || !host) return;
  var state = { books: [], labels: {}, order: [], filters: {} };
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
  function value(id) { var el = document.getElementById(id); return el ? el.value : ''; }
  function currentFilters() {
    return { query: value('librarySearch'), category: value('libraryCategoryFilter') || 'all', localQuery: value('textBookSearch') };
  }
  function sectionOf(book) { return String(book.section || 'salaf'); }
  function allowed(book, filters) {
    var category = filters && filters.category ? filters.category : 'all';
    if (!category || category === 'all' || category === 'books') return true;
    return sectionOf(book) === category;
  }
  /* بحث القسم الخاص به + بحث المكتبة الموحّد، بمحرّك واحد وخطة بديلة إن لم يُحمَّل. */
  function pick(books, filters) {
    var query = [filters && filters.query, filters && filters.localQuery].filter(Boolean).join(' ').trim();
    var pool = books.filter(function (book) { return allowed(book, filters); });
    var shared = window.HaressLibrarySearch;
    if (shared) return shared.search(pool, query);
    var needle = query.toLocaleLowerCase('ar');
    if (!needle) return pool;
    return pool.filter(function (book) {
      return [book.title, book.author, book.subject, sectionOf(book)].some(function (item) {
        return String(item || '').trim().toLocaleLowerCase('ar').indexOf(needle) !== -1;
      });
    });
  }
  function orderIndex(id) { var at = state.order.indexOf(id); return at < 0 ? 99 : at; }
  function render(filters) {
    state.filters = filters || state.filters || {};
    if (!state.books.length) return;
    var books = state.books.filter(function (b) { return b.section !== 'shia'; });
    var shown = pick(books, state.filters);
    var query = [state.filters.query, state.filters.localQuery].filter(Boolean).join(' ').trim();
    host.replaceChildren();
    var groups = [];
    shown.forEach(function (b) { var id = sectionOf(b); if (groups.indexOf(id) < 0) groups.push(id); });
    groups.sort(function (a, b) { return orderIndex(a) - orderIndex(b); });
    groups.forEach(function (id) {
      if (state.labels[id]) { var h = document.createElement('h4'); h.className = 'text-books-group'; h.textContent = state.labels[id]; host.appendChild(h); }
      var grid = document.createElement('div'); grid.className = 'editorial-library';
      shown.filter(function (b) { return sectionOf(b) === id; }).forEach(function (b) { grid.appendChild(card(b)); });
      host.appendChild(grid);
    });
    /* بلا بحث يبقى القسم ظاهرًا كما كان؛ ومع بحث لا يظهر إلا إذا كان فيه ما يطابق. */
    section.hidden = query ? !shown.length : false;
  }
  window.HaressTextBooksApply = function (filters) { render(filters || currentFilters()); };
  var localSearch = document.getElementById('textBookSearch');
  if (localSearch) localSearch.addEventListener('input', function () { render(currentFilters()); });
  fetch('/v3/texts/index.json', { headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      var books = data && Array.isArray(data.books) ? data.books.filter(function (b) { return /^[a-z0-9-]+$/.test(String(b.id || '')) && b.title && b.chunks > 0; }) : [];
      if (!books.length) return;
      state.books = books;
      var order = data && Array.isArray(data.sections) ? data.sections : [];
      state.order = order.map(function (s) { return s && s.id; }).filter(Boolean);
      order.forEach(function (s) { if (s && s.id) state.labels[s.id] = s.title; });
      section.hidden = false;
      render(currentFilters());
    })
    .catch(function () { /* sections stay hidden */ });
})();
