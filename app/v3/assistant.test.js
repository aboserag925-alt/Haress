const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const A = require('./assistant.js');
const archive = JSON.parse(fs.readFileSync(path.join(__dirname, 'archive/archive-data.json'), 'utf8'));
const books = JSON.parse(fs.readFileSync(path.join(__dirname, '../books.json'), 'utf8'));
const idx = A.buildIndex({ archive, books, youtube: { items: [{ title: 'مجلس قراءة وشرح صحيح مسلم 70', url: 'https://www.youtube.com/watch?v=aHzqBHCyrUo' }] } });
const urls = new Set(idx.map((i) => i.url));

test('index is built from library data only and has links', () => {
  assert.ok(idx.length >= 15);
  idx.forEach((i) => assert.match(i.url, /^(https:\/\/|\/)/));
});
test('a question about a library lesson returns that lesson with its link', () => {
  const r = A.answer('أين شرح العقيدة الواسطية؟', idx);
  assert.equal(r.found, true);
  assert.ok(r.sources[0].title.includes('الواسطية'));
  assert.match(r.sources[0].url, /youtube\.com\/watch/);
});
test('book question finds the book', () => {
  const r = A.answer('صحيح مسلم', idx);
  assert.equal(r.found, true);
  assert.ok(r.sources.some((s) => s.title.includes('مسلم')));
});
test('every returned source is an item of the library index (nothing invented)', () => {
  ['العقيدة', 'الحديث', 'تفسير', 'منهاج السنة', 'سيرة', 'اصول الفقه'].forEach((q) => {
    A.answer(q, idx).sources.forEach((s) => assert.ok(urls.has(s.url)));
  });
});
test('a question outside the library gets no answer and no sources', () => {
  ['كم سعر الدولار اليوم', 'وصفة كيك الشوكولاتة', 'who won the football match'].forEach((q) => {
    const r = A.answer(q, idx);
    assert.equal(r.found, false);
    assert.equal(r.sources.length, 0);
  });
});
test('empty or stop-word-only questions are rejected', () => {
  assert.equal(A.answer('', idx).found, false);
  assert.equal(A.answer('ما هو', idx).found, false);
});
test('unsafe urls are dropped from the index', () => {
  const bad = A.buildIndex({ youtube: { items: [{ title: 'x', url: 'javascript:alert(1)' }, { title: 'y', url: 'http://insecure.example/' }] } });
  assert.equal(bad.length, 0);
});
test('free allowance is 3 questions per browser', () => {
  const store = {};
  global.localStorage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } };
  assert.equal(A.remaining(), 3);
  A.consume(); A.consume(); assert.equal(A.remaining(), 1);
  A.consume(); assert.equal(A.remaining(), 0);
  A.consume(); assert.equal(A.remaining(), 0);
});
test('page wires the assistant script and form, and the module has no AI or secret endpoints', () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  assert.match(html, /assistant\.js\?v=/);
  assert.match(html, /id="assistForm"/);
  const src = fs.readFileSync(path.join(__dirname, 'assistant.js'), 'utf8');
  assert.doesNotMatch(src, /openai|gemini|anthropic|api[_-]?key|Authorization/i);
  const fetched = [...src.matchAll(/fetchJson\('([^']+)'\)/g)].map((m) => m[1]);
  fetched.forEach((u) => assert.match(u, /^\//));
});
