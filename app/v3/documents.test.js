'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const docs = require('./documents.js');

const data = {
  published: true,
  items: [
    { id: 'manuscript-1', title: 'مخطوطة تفسير ابن كثير', description: 'نسخة بخط النسخ', source: 'مكتبة الجامع الأزهر', type: 'image', file: '/v3/documents/manuscript-1.jpg', image: '/v3/documents/manuscript-1-thumb.jpg', extractedText: 'بسم الله الرحمن الرحيم' },
    { id: 'waqf-1', title: 'وثيقة وقف', description: 'حجة وقف قديمة', source: 'أرشيف الأسرة', type: 'pdf', file: 'https://example.org/waqf.pdf', extractedText: 'الحمد لله وحده' },
    { id: 'photo-2', title: 'صورة المخطوط', source: 'أرشيف الأسرة', file: 'https://example.org/photo.jpg' }
  ]
};

test('nothing shows until the data file declares publishing', () => {
  assert.deepEqual(docs.normalizeIndex({ published: false, items: data.items }), []);
  assert.deepEqual(docs.normalizeIndex({ items: data.items }), []);
  assert.deepEqual(docs.normalizeIndex(null), []);
  assert.equal(docs.normalizeIndex(data).length, 3);
});

test('an item needs a safe id, a title and a link that can be opened', () => {
  assert.equal(docs.normalizeItem({ id: 'bad id', title: 'x', file: '/v3/a.jpg' }), null);
  assert.equal(docs.normalizeItem({ id: 'ok', title: '', file: '/v3/a.jpg' }), null);
  assert.equal(docs.normalizeItem({ id: 'ok', title: 'x' }), null);
  assert.equal(docs.normalizeItem({ id: 'ok', title: 'x', file: 'javascript:alert(1)' }), null);
  assert.equal(docs.normalizeItem({ id: 'ok', title: 'x', file: '//evil.example/a.jpg' }), null);
  assert.equal(docs.normalizeItem({ id: 'ok', title: 'x', file: 'http://example.org/a.jpg' }), null);
  const image = docs.normalizeItem({ id: 'ok', title: 'x', type: 'image', file: '/v3/a.txt' });
  assert.equal(image, null, 'an image entry without an image is dropped');
});

test('the type comes from the declared value or the file extension', () => {
  const [manuscript, waqf, photo] = docs.normalizeIndex(data);
  assert.equal(manuscript.type, 'image');
  assert.equal(manuscript.preview, '/v3/documents/manuscript-1-thumb.jpg');
  assert.equal(waqf.type, 'pdf');
  assert.equal(waqf.preview, '', 'a PDF has no image preview unless one is given');
  assert.equal(photo.type, 'image');
  assert.equal(photo.preview, 'https://example.org/photo.jpg');
  assert.equal(docs.normalizeItem({ id: 'p', title: 'x', file: 'https://example.org/a.PDF' }).type, 'pdf');
});

test('search covers the title, the description, the source and the extracted text', () => {
  const items = docs.normalizeIndex(data);
  assert.deepEqual(docs.visible(items, { query: 'ابن كثير' }).map((d) => d.id), ['manuscript-1']);
  assert.deepEqual(docs.visible(items, { query: 'وقف' }).map((d) => d.id), ['waqf-1']);
  assert.deepEqual(docs.visible(items, { query: 'أرشيف الأسرة' }).map((d) => d.id), ['waqf-1', 'photo-2']);
  assert.deepEqual(docs.visible(items, { query: 'الرحمن الرحيم' }).map((d) => d.id), ['manuscript-1']);
  assert.deepEqual(docs.visible(items, { query: 'زندقة' }), []);
});

test('the type filter and the local search work together with the unified query', () => {
  const items = docs.normalizeIndex(data);
  assert.deepEqual(docs.visible(items, { type: 'pdf' }).map((d) => d.id), ['waqf-1']);
  assert.deepEqual(docs.visible(items, { type: 'image' }).map((d) => d.id), ['manuscript-1', 'photo-2']);
  assert.deepEqual(docs.visible(items, { query: 'مخطوط', localQuery: 'ابن كثير' }).map((d) => d.id), ['manuscript-1']);
  assert.deepEqual(docs.visible(items, { query: 'مخطوط', localQuery: 'وقف' }), []);
  assert.equal(docs.visible(items, {}).length, 3);
});

/* ---- الوثائق القادمة من قنوات تليجرام (/api/telegram-documents) ---- */
const api = {
  ok: true,
  channels: [{ handle: 'chan-a', label: 'قناة أ' }, { handle: 'chan-b', label: 'قناة ب' }],
  items: [
    { id: 'chan-a-1', channel: 'chan-a', channelLabel: 'قناة أ', postId: 1, title: 'صفحة من الكافي', description: 'نص الصفحة', image: 'https://cdn4.telesco.pe/file/a.jpg', postUrl: 'https://t.me/chan-a/1' },
    { id: 'chan-a-2', channel: 'chan-a', channelLabel: 'قناة أ', postId: 2, title: 'وثيقة ثانية', image: 'https://cdn4.telesco.pe/file/b.jpg', postUrl: 'https://t.me/chan-a/2' },
    { id: 'chan-b-3', channel: 'chan-b', channelLabel: 'قناة ب', postId: 3, title: 'حديث عائشة', image: 'https://cdn4.telesco.pe/file/c.jpg', postUrl: 'https://t.me/chan-b/3' }
  ]
};

test('a live item keeps its own source, collection and post link', () => {
  const items = docs.normalizeApiIndex(api);
  assert.equal(items.length, 3);
  const [first] = items;
  assert.equal(first.type, 'image');
  assert.equal(first.file, 'https://cdn4.telesco.pe/file/a.jpg');
  assert.equal(first.preview, first.file);
  assert.equal(first.collection, '', 'the channel name never reaches the page');
  assert.equal(first.collectionKey, 'chan-a');
  assert.equal(first.postUrl, 'https://t.me/chan-a/1');
});

test('a live item without a usable image, id or on a foreign scheme is dropped', () => {
  assert.equal(docs.normalizeApiItem({ id: 'x', title: 't', image: 'http://cdn4.telesco.pe/file/a.jpg' }), null, 'the image must be https');
  assert.equal(docs.normalizeApiItem({ id: 'x', title: 't', image: 'https://cdn4.telesco.pe/file/a.html' }), null);
  assert.equal(docs.normalizeApiItem({ id: 'bad id', title: 't', image: 'https://cdn4.telesco.pe/file/a.jpg' }), null);
  assert.equal(docs.normalizeApiItem({ id: 'x', image: 'https://cdn4.telesco.pe/file/a.jpg' }).title, 'وثيقة مصورة');
  assert.equal(docs.normalizeApiItem({ id: 'x', title: 't', image: 'https://cdn4.telesco.pe/file/a.jpg', postUrl: 'javascript:alert(1)' }).postUrl, '');
  assert.deepEqual(docs.normalizeApiIndex(null), []);
  assert.deepEqual(docs.normalizeApiIndex({ items: 'no' }), []);
});

test('collections are one per source channel, with their counts', () => {
  const items = docs.normalizeApiIndex(api);
  assert.deepEqual(docs.collectionsOf(items), [
    { key: 'chan-a', label: 'وثائق ومخطوطات ١', count: 2 },
    { key: 'chan-b', label: 'وثائق ومخطوطات ٢', count: 1 }
  ]);
  assert.deepEqual(docs.collectionsOf([]), []);
});

test('the collection filter and the search work together', () => {
  const items = docs.normalizeApiIndex(api);
  assert.deepEqual(docs.visible(items, { collection: 'chan-b' }).map((d) => d.id), ['chan-b-3']);
  assert.deepEqual(docs.visible(items, { collection: 'chan-a', query: 'الكافي' }).map((d) => d.id), ['chan-a-1']);
  assert.deepEqual(docs.visible(items, { collection: 'chan-b', query: 'الكافي' }), []);
  assert.equal(docs.visible(items, {}).length, 3);
  assert.deepEqual(docs.visible(items, { type: 'pdf' }), []);
});

test('zoom steps stop at both ends and wrap around the list', () => {
  assert.equal(docs.zoomStep(1, 1), 1.5);
  assert.equal(docs.zoomStep(1, -1), 1);
  assert.equal(docs.zoomStep(4, 1), 4);
  assert.equal(docs.zoomStep(2, -1), 1.5);
  assert.equal(docs.zoomLabel(1.5), '١٥٠٪');
  assert.equal(docs.zoomLabel(1), '١٠٠٪');
  assert.equal(docs.stepIndex(0, 3, -1), 2);
  assert.equal(docs.stepIndex(2, 3, 1), 0);
  assert.equal(docs.stepIndex(0, 0, 1), 0);
});

/* ---- مرادفات الأحداث المشهورة ---- */
test('a famous name reaches the documents written in another wording', () => {
  const groups = [
    { label: 'كسر الضلع', terms: ['كسر الضلع', 'الهجوم على الدار', 'فاطمة', 'الزهراء'] },
    { label: 'الرزية', terms: ['الرزية', 'رزية الخميس', 'قلم وقرطاس'] }
  ];
  docs.setSynonyms(groups);
  const items = docs.normalizeApiIndex({
    items: [
      { id: 'a', channel: 'c1', title: 'الهجوم على دار فاطمة', image: 'https://cdn4.telesco.pe/file/a.jpg' },
      { id: 'b', channel: 'c1', title: 'رزية الخميس', description: 'قلم وقرطاس', image: 'https://cdn4.telesco.pe/file/b.jpg' },
      { id: 'c', channel: 'c1', title: 'وثيقة في الزكاة', image: 'https://cdn4.telesco.pe/file/c.jpg' }
    ]
  });
  assert.deepEqual(docs.visible(items, { query: 'كسر الضلع' }).map((d) => d.id), ['a']);
  assert.deepEqual(docs.visible(items, { query: 'الرزية' }).map((d) => d.id), ['b']);
  assert.deepEqual(docs.visible(items, { query: 'فاطمة' }).map((d) => d.id), ['a'], 'the same group works from any of its words');
  assert.deepEqual(docs.visible(items, { query: 'الزكاة' }).map((d) => d.id), ['c']);
  assert.ok(docs.expandQuery('قلم وقرطاس').some(function (phrase) { return phrase.indexOf('رزي') >= 0; }), 'any word of the group expands to the whole group');
  docs.setSynonyms([]);
});

/* ---- تصفّح الأرشيف على دفعات ---- */
test('each page adds its documents once and the cursor moves forward until it stops', () => {
  const page1 = docs.normalizeApiIndex({ items: [
    { id: 'c-3', channel: 'c', title: 'أ', image: 'https://cdn4.telesco.pe/file/3.jpg' },
    { id: 'c-2', channel: 'c', title: 'ب', image: 'https://cdn4.telesco.pe/file/2.jpg' }
  ] });
  const page2 = docs.normalizeApiIndex({ items: [
    { id: 'c-2', channel: 'c', title: 'ب', image: 'https://cdn4.telesco.pe/file/2.jpg' },
    { id: 'c-1', channel: 'c', title: 'ج', image: 'https://cdn4.telesco.pe/file/1.jpg' }
  ] });
  const target = [];
  const seen = {};
  const seenCursors = {};
  assert.equal(docs.mergeDocuments(target, seen, page1), 2);
  assert.equal(docs.mergeDocuments(target, seen, page2), 1, 'the repeated document is not added twice');
  assert.equal(target.length, 3, 'the list grows with every page');

  assert.equal(docs.cursorParam({ c: 2, d: 7 }), 'c:2,d:7');
  assert.equal(docs.cursorParam({}), '');
  assert.equal(docs.nextCursor({ c: 2 }, seenCursors), 'c:2');
  assert.equal(docs.nextCursor({ c: 2 }, seenCursors), '', 'the same cursor is never followed twice');
  assert.equal(docs.nextCursor({ c: 0 }, seenCursors), '', 'a zero cursor means the archive ended');
});

test('a failed or empty source produces a settled status instead of permanent loading', () => {
  assert.equal(docs.documentPhase({ items: [], loading: true }, 0), 'loading');
  assert.equal(docs.documentPhase({ items: [], failed: true, loading: false }, 0), 'failed');
  assert.equal(docs.documentPhase({ items: [], failed: false, loading: false }, 0), 'empty');
  assert.equal(docs.documentPhase({ items: api.items }, 0), 'no-matches');
  assert.equal(docs.documentPhase({ items: api.items, failed: true }, 1), 'ready');
});
