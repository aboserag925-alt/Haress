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
