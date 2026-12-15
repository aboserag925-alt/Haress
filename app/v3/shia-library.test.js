'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const shia = require('./shia-library.js');

const index = {
  sections: [{ id: 'shia', title: 'كتب الشيعة الإمامية' }],
  books: [
    { id: 'al-kafi', title: 'الكافي', author: 'الشيخ الكليني', subject: 'الحديث', section: 'shia', chunks: 29 },
    { id: 'nahj-balagha', title: 'نهج البلاغة', author: 'الشريف الرضي', subject: 'الأدب والخطابة', section: 'shia', chunks: 3 },
    { id: 'sahih-bukhari', title: 'صحيح البخاري', author: 'البخاري', subject: 'الحديث', section: 'hadith', chunks: 120 },
    { id: 'broken id', title: 'كتاب بمعرّف غير صالح', section: 'shia', chunks: 4 },
    { id: 'empty-book', title: 'كتاب بلا نص', section: 'shia', chunks: 0 }
  ]
};

test('the Shia library takes whole books from the Shia section only', () => {
  const books = shia.booksFromIndex(index);
  assert.deepEqual(books.map((b) => b.id), ['al-kafi', 'nahj-balagha']);
  assert.equal(books[0].classification, 'غير مصنّف');
  assert.equal(books[0].source, 'الشيخ الكليني');
  assert.equal(books[0].href, '/v3/text-reader.html?book=al-kafi');
  assert.deepEqual(shia.booksFromIndex(null), []);
  assert.deepEqual(shia.booksFromIndex({ books: 'nope' }), []);
});

test('a classification overlay labels a book without touching the rest', () => {
  const books = shia.booksFromIndex(index);
  const merged = shia.merge(books, {
    items: [
      { id: 'al-kafi', classification: 'رواية', note: 'يُقرأ مع بيان الأسانيد.' },
      { id: 'nahj-balagha', classification: 'شبهة' },
      { id: 'not-in-index', classification: 'شبهة' }
    ]
  });
  assert.equal(merged.length, 2);
  assert.equal(merged[0].classification, 'رواية');
  assert.equal(merged[0].note, 'يُقرأ مع بيان الأسانيد.');
  assert.equal(merged[1].classification, 'شبهة');
  assert.equal(merged[1].source, 'الشريف الرضي');
});

test('an unknown classification falls back to غير مصنّف, and a whole new book needs a safe link', () => {
  const merged = shia.merge([], {
    items: [
      { id: 'new-book', title: 'كتاب جديد', source: 'مصدر', classification: 'تصحيح وتضعيف', href: 'https://example.org/book' },
      { id: 'bad-link', title: 'كتاب برابط غير آمن', href: 'javascript:alert(1)' },
      { id: 'odd-label', title: 'كتاب بتصنيف غريب', classification: 'مجهول', href: '/v3/text-reader.html?book=x' }
    ]
  });
  assert.deepEqual(merged.map((b) => b.id), ['new-book', 'odd-label']);
  assert.equal(merged[0].classification, 'تصحيح وتضعيف');
  assert.equal(merged[1].classification, 'غير مصنّف');
});

test('classifications and sources list only what the library actually holds', () => {
  const merged = shia.merge(shia.booksFromIndex(index), { items: [{ id: 'al-kafi', classification: 'رواية' }] });
  assert.deepEqual(shia.classifications(merged), ['رواية', 'غير مصنّف']);
  assert.deepEqual(shia.sources(merged), ['الشريف الرضي', 'الشيخ الكليني']);
  assert.deepEqual(shia.classifications([]), []);
});

test('search folds Arabic forms, and every word must match', () => {
  const books = shia.booksFromIndex(index);
  assert.deepEqual(shia.visible(books, { query: 'الكافي' }).map((b) => b.id), ['al-kafi']);
  assert.deepEqual(shia.visible(books, { query: 'الكليني' }).map((b) => b.id), ['al-kafi']);
  assert.deepEqual(shia.visible(books, { query: 'نهج البلاغه' }).map((b) => b.id), ['nahj-balagha']);
  assert.deepEqual(shia.visible(books, { query: 'الكافي البخاري' }), []);
  assert.equal(shia.visible(books, {}).length, 2);
});

test('the classification and source filters narrow the list before the search', () => {
  const books = shia.merge(shia.booksFromIndex(index), { items: [{ id: 'al-kafi', classification: 'رواية' }] });
  assert.deepEqual(shia.visible(books, { classification: 'رواية' }).map((b) => b.id), ['al-kafi']);
  assert.deepEqual(shia.visible(books, { classification: 'غير مصنّف' }).map((b) => b.id), ['nahj-balagha']);
  assert.deepEqual(shia.visible(books, { classification: 'شبهة' }), []);
  assert.deepEqual(shia.visible(books, { source: 'الشريف الرضي' }).map((b) => b.id), ['nahj-balagha']);
});

test('a hosted book keeps its printed-edition link, and only an https one', () => {
  const index = {
    books: [
      { id: 'al-kafi', title: 'الكافي', author: 'أبو جعفر محمد بن يعقوب الكليني', section: 'shia', chunks: 29, official_url: 'https://alfeker.net/b/1443/' },
      { id: 'bihar-anwar', title: 'بحار الأنوار', author: 'العلامة محمد باقر المجلسي', section: 'shia', chunks: 275, official_url: 'javascript:alert(1)' },
      { id: 'nahj-balagha', title: 'نهج البلاغة', author: 'الشريف الرضي (جامع الكتاب)', section: 'shia', chunks: 3 }
    ]
  };
  const books = shia.booksFromIndex(index);
  assert.equal(books[0].official_url, 'https://alfeker.net/b/1443/');
  assert.equal(books[0].href, '/v3/text-reader.html?book=al-kafi');
  assert.equal(books[1].official_url, '');
  assert.equal(books[2].official_url, '');
});

test('a link-only book from the overlay never carries a second printed link', () => {
  const merged = shia.merge([], { items: [{ id: 'irshad-al-mufid', title: 'الإرشاد', source: 'شبكة الفكر', href: 'https://alfeker.net/b/3120/' }] });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].href, 'https://alfeker.net/b/3120/');
  assert.equal(merged[0].official_url, '');
  assert.equal(merged[0].source, 'شبكة الفكر');
});

test('the shipped overlay is well formed: unique slugs, https links, a named source', () => {
  const overlay = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, 'shia-library.json'), 'utf8'));
  assert.ok(Array.isArray(overlay.items) && overlay.items.length > 0);
  const ids = new Set();
  overlay.items.forEach((entry) => {
    assert.match(String(entry.id), /^[a-z0-9-]+$/, 'bad id: ' + entry.id);
    assert.ok(!ids.has(entry.id), 'duplicate id: ' + entry.id);
    ids.add(entry.id);
    assert.ok(String(entry.source || '').trim(), 'missing source: ' + entry.id);
    if (entry.href) {
      assert.match(entry.href, /^https:\/\//, 'unsafe href: ' + entry.id);
      assert.ok(String(entry.title || '').trim(), 'missing title: ' + entry.id);
      assert.ok(String(entry.author || '').trim(), 'missing author: ' + entry.id);
    }
  });
});
