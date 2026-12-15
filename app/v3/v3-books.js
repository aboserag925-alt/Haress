(function () {
  'use strict';
  var host = document.getElementById('bookItems');
  var status = document.getElementById('booksStatus');
  if (!host) return;
  var books = [];
  var loaded = false;
  function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }
  function currentFilters() {
    return {
      query: document.getElementById('librarySearch') ? document.getElementById('librarySearch').value : '',
      category: document.getElementById('libraryCategoryFilter') ? document.getElementById('libraryCategoryFilter').value : 'all',
      sheikh: document.getElementById('librarySheikhFilter') ? document.getElementById('librarySheikhFilter').value : 'all',
      sort: document.getElementById('librarySort') ? document.getElementById('librarySort').value : 'newest',
      localQuery: document.getElementById('bookSearch') ? document.getElementById('bookSearch').value : ''
    };
  }
  function render(filters) {
    filters = filters || currentFilters();
    host.replaceChildren();
    var shared = window.HaressLibrarySearch;
    /* بحث القسم الخاص به + بحث المكتبة الموحّد: كلاهما بالكلمات، وكل كلمة يجب أن تُطابق. */
    var query = [filters.query, filters.localQuery].filter(Boolean).join(' ').trim();
    var pool = books.filter(function (book) {
      if (filters.category && filters.category !== 'all' && filters.category !== 'books') return false;
      if (filters.sheikh && filters.sheikh !== 'all') return false;
      return true;
    });
    /* كل بطاقة تحمل نوعها «كتب PDF» فيطالها البحث بكلمة «كتب»، والمحرّك المشترك يرتّبها بالصلة. */
    var visible = shared ? shared.search(pool.map(function (book) {
      return Object.assign({}, book, { typeLabel: 'كتب PDF' });
    }), query) : pool;
    if (!shared && query) {
      var needle = String(query).trim().toLocaleLowerCase('ar');
      visible = pool.filter(function (book) {
        return [book.title, book.scope, book.description, book.author, book.sheikh, 'كتب PDF'].some(function (value) {
          return String(value || '').trim().toLocaleLowerCase('ar').includes(needle);
        });
      });
    }
    if (filters.sort === 'name') visible.sort(function (a, b) { return String(a.title || '').localeCompare(String(b.title || ''), 'ar'); });
    if (!visible.length) {
      if (status) status.textContent = loaded ? (books.length ? 'لا توجد كتب تطابق البحث أو التصفية.' : 'لا توجد كتب منشورة حاليًا.') : 'جارٍ تحميل الكتب…';
      return;
    }
    if (status) status.textContent = 'عدد الكتب: ' + arDigits(visible.length);
    visible.forEach(function (book) {
      var card = document.createElement('article'); card.className = 'v3-library-entry';
      var title = document.createElement('h3'); title.textContent = book.title || 'كتاب علمي';
      var meta = document.createElement('p'); meta.className = 'library-card-meta';
      meta.textContent = 'المؤلف: ' + (book.author || book.sheikh || 'غير محدد') + ' · التصنيف: كتب PDF · النوع: كتاب PDF';
      var scope = document.createElement('p'); scope.textContent = book.scope || book.description || '';
      var details = document.createElement('p'); details.textContent = (book.pages ? arDigits(book.pages) : '—') + ' صفحة مصورة · ' + arDigits(Array.isArray(book.parts) ? book.parts.length : 0) + ' أجزاء للعرض والتحميل';
      var link = document.createElement('a'); link.className = 'outline-action'; link.href = '/books-reader.html?id=' + encodeURIComponent(book.id);
      link.textContent = 'قراءة PDF داخل المكتبة';
      card.append(title, meta, scope, details, link); host.appendChild(card);
    });
  }
  window.HaressBooksRender = render;
  /* البحث وتغيير التصفية يعيدان الرسم من وحدة التحكم المركزية في v3-runtime،
     فلا مستمع لحقل البحث هنا كي لا يتكرر الرسم مرتين مع كل حرف. */
  ['libraryCategoryFilter', 'librarySheikhFilter', 'librarySort'].forEach(function (id) {
    var control = document.getElementById(id);
    if (control) control.addEventListener('change', function () { render(); });
  });
  var bookSearch = document.getElementById('bookSearch');
  if (bookSearch) bookSearch.addEventListener('input', function () { render(); });
  fetch('/books.json', { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) })
    .then(function (response) { if (!response.ok) throw new Error('Book index request failed'); return response.json(); })
    .then(function (result) {
      if (!Array.isArray(result)) throw new Error('Invalid book index');
      books = result; loaded = true; render();
    })
    .catch(function () { if (status) status.textContent = 'تعذر تحميل فهرس الكتب الآن.'; });
})();
