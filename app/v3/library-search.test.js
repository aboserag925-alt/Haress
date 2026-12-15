'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const search = require('./library-search.js');
const media = require('./library-media.js');

const shelf = [
  { id: 'a', title: 'شرح صحيح البخاري', sheikh: 'د. خالد الحارس', description: 'مجلس في الحديث', collectionTitle: 'صحيح البخاري', uploadedAt: '2026-11-01T10:00:00Z' },
  { id: 'b', title: 'أصول التفسير', author: 'د. خالد الحارس', description: 'قُرآن وعلومه', category: 'books', uploadedAt: '2026-11-05T10:00:00Z' },
  { id: 'c', title: 'الكتاب المصوَّر', description: 'نسخة مصورة من مكتبة', category: 'books' },
  { id: 'd', title: 'العقيدة الواسطية', description: 'شرح متن', sheikh: 'أحمد بن تيمية', uploadedAt: '2026-11-03T10:00:00Z' }
];

test('normalize folds Arabic letter forms, diacritics, tatweel and Arabic-Indic digits', () => {
  assert.equal(search.normalize('قُرْآن'), 'قران');
  assert.equal(search.normalize('أصول'), 'اصول');
  assert.equal(search.normalize('إِسْنَاد'), 'اسناد');
  assert.equal(search.normalize('مكتبة'), 'مكتبه');
  assert.equal(search.normalize('مصوَّر'), 'مصور');
  assert.equal(search.normalize('الـــكتاب'), 'الكتاب');
  assert.equal(search.normalize('المجلس ٢٠٢٦'), 'المجلس 2026');
  assert.equal(search.normalize('  عدة   مسافات  '), 'عده مسافات');
  assert.equal(search.normalize(null), '');
});

test('a search for a plain alef finds the hamza spelling and the reverse', () => {
  assert.deepEqual(search.search(shelf, 'اصول').map((item) => item.id), ['b']);
  assert.deepEqual(search.search(shelf, 'أصول').map((item) => item.id), ['b']);
  assert.deepEqual(search.search(shelf, 'قران').map((item) => item.id), ['b']);
  assert.deepEqual(search.search(shelf, 'مكتبه').map((item) => item.id), ['c']);
});

test('every word of the query must match, so extra words narrow instead of widening', () => {
  assert.deepEqual(search.search(shelf, 'صحيح').map((item) => item.id), ['a']);
  assert.deepEqual(search.search(shelf, 'صحيح البخاري').map((item) => item.id), ['a']);
  assert.deepEqual(search.search(shelf, 'صحيح مسلم').map((item) => item.id), []);
  assert.deepEqual(search.search(shelf, 'خالد تفسير').map((item) => item.id), ['b']);
});

test('relevance puts a title hit above a description hit, and a word start above a mid-word hit', () => {
  const titleFirst = [
    { id: 'desc', title: 'مادة أخرى', description: 'شرح صحيح مسلم' },
    { id: 'title', title: 'صحيح مسلم', description: 'حديث' }
  ];
  assert.deepEqual(search.search(titleFirst, 'صحيح').map((item) => item.id), ['title', 'desc']);
  const wordStart = [
    { id: 'mid', title: 'مادة', description: 'التصحيح النحوي' },
    { id: 'start', title: 'مادة', description: 'شرح صحيح مسلم' }
  ];
  assert.deepEqual(search.search(wordStart, 'صحيح').map((item) => item.id), ['start', 'mid']);
  // كلمة داخل العنوان تسبق كلمة في أول الوصف: وزن العنوان أثقل من الوصف
  const weightOrder = [
    { id: 'desc-start', title: 'مادة', description: 'صحيح مسلم' },
    { id: 'title-mid', title: 'التصحيح النحوي', description: 'لغة' }
  ];
  assert.deepEqual(search.search(weightOrder, 'صحيح').map((item) => item.id), ['title-mid', 'desc-start']);
});

test('an empty query keeps the incoming order, and unknown words return nothing', () => {
  assert.deepEqual(search.search(shelf, '').map((item) => item.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(search.search(shelf, '   ').map((item) => item.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(search.search(shelf, 'زندقة').map((item) => item.id), []);
});

test('ties fall back to the newest item, then to the original order', () => {
  const list = [
    { id: 'old', title: 'مجلس الحديث', uploadedAt: '2026-01-01T00:00:00Z' },
    { id: 'new', title: 'مجلس الحديث', uploadedAt: '2026-06-01T00:00:00Z' },
    { id: 'none', title: 'مجلس الحديث' }
  ];
  assert.deepEqual(search.search(list, 'مجلس').map((item) => item.id), ['new', 'old', 'none']);
});

test('segments mark the matched part of the original text, diacritics included', () => {
  const parts = search.segments('شرح صحيح البخاري', 'صحيح');
  assert.deepEqual(parts.filter((part) => part.hit).map((part) => part.text), ['صحيح']);
  assert.equal(parts.map((part) => part.text).join(''), 'شرح صحيح البخاري');
  const folded = search.segments('أصول التفسير', 'اصول');
  assert.deepEqual(folded.filter((part) => part.hit).map((part) => part.text), ['أصول']);
  assert.deepEqual(search.segments('لا شيء هنا', 'زندقة'), [{ text: 'لا شيء هنا', hit: false }]);
});

test('matches answers for a single string the way the ranked search does', () => {
  assert.equal(search.matches('قُرآن وعلومه', 'قران'), true);
  assert.equal(search.matches('قُرآن وعلومه', 'فقه'), false);
  assert.equal(search.matches('أي نص', ''), true);
});

test('the library list uses the shared engine, so ranking and folding reach every card', () => {
  assert.deepEqual(media.search(shelf, 'قران').map((item) => item.id), ['b']);
  assert.deepEqual(media.search(shelf, 'خالد').map((item) => item.id), ['b', 'a']);
  const filtered = media.filterSort(shelf, { query: 'كتاب' });
  assert.deepEqual(filtered.map((item) => item.id), ['c']);
  // التصفية بالتصنيف تبقى كما هي، والترتيب بالصلة يسبق ترتيب التاريخ عند وجود بحث
  assert.deepEqual(media.filterSort(shelf, { query: 'شرح' }).map((item) => item.id), ['a', 'd']);
  assert.deepEqual(media.filterSort(shelf, { category: 'books' }).map((item) => item.id), ['b', 'c']);
});
