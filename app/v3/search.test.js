const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const search = require('./search.js');

const ROOT = path.join(__dirname);

function fakeFetch(map) {
  return async (url) => {
    const key = Object.keys(map).find((prefix) => String(url).startsWith(prefix));
    if (!key) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(map[key]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

test('the page loads the shared engine, the search script, and the app mode script first', () => {
  const html = fs.readFileSync(path.join(ROOT, 'search.html'), 'utf8');
  assert.match(html, /<head>\s*<script src="\/v3\/app-mode\.js"><\/script>/);
  assert.match(html, /library-search\.js/);
  assert.match(html, /search\.js/);
  assert.match(html, /id="searchInput"/);
});

test('four sources, each with its own public endpoint', () => {
  assert.deepEqual(search.SOURCES.map((entry) => entry.key), ['lectures', 'books', 'answers', 'topics']);
  assert.equal(search.url('lectures', 'الصلاة'), '/api/lessons/search?limit=25&q=' + encodeURIComponent('الصلاة'));
  assert.equal(search.url('topics', 'الصلاة'), '/api/forum/search?q=' + encodeURIComponent('الصلاة'));
  assert.equal(search.url('books', 'الصلاة'), '/api/library');
  assert.equal(search.url('answers', 'الصلاة'), '/api/answered-questions');
});

test('every source row becomes a card with a real link', () => {
  assert.equal(search.cards.lectureCard({ id: 'abc', title: 'شرح الواسطية', sheikh: 'الشيخ' }).href, '/v3/');
  assert.equal(search.cards.lectureCard({ videoId: 'xyz', title: 'درس' }).href, '/v3/lesson/youtube-xyz');
  assert.equal(search.cards.bookCard({ id: 'b1', title: 'كتاب', kind: 'document' }).href, '/api/library/files/b1');
  assert.equal(search.cards.bookCard({ id: 'b2', title: 'كتاب نصي' }).href, '/v3/text-reader.html?book=b2');
  assert.equal(search.cards.topicCard({ id: 't1', title: 'موضوع' }).href, '/v3/forum#/t/t1');
  assert.equal(search.cards.answerCard({ question: 'سؤال', answer: 'جواب' }).title, 'سؤال');
});

test('rows are read from the shape each endpoint actually returns', () => {
  assert.equal(search.rowsOf('lectures', { results: [{ title: 'أ' }] }).length, 1);
  assert.equal(search.rowsOf('books', [{ title: 'ب' }]).length, 1);
  assert.equal(search.rowsOf('answers', { items: [{ question: 'ج' }] }).length, 1);
  assert.equal(search.rowsOf('topics', { items: [{ title: 'د' }] }).length, 1);
  assert.deepEqual(search.rowsOf('topics', null), []);
});

test('Arabic forms match: diacritics, alef shapes and taa marbuta are ignored', () => {
  const rows = [{ title: 'الصَّلَاةُ في الإسلام' }, { title: 'كتاب في الفقه' }];
  const section = search.buildSection('books', 'الكتب', rows, 'الصلاه');
  assert.equal(section.total, 1);
  assert.match(section.items[0].title, /الصَّلَاةُ/);
});

test('one failing source does not empty the others', async () => {
  const fetchImpl = fakeFetch({
    '/api/lessons/search': { results: [{ title: 'شرح كتاب التوحيد', sheikh: 'الشيخ' }] },
    '/api/forum/search': { items: [{ id: 't9', title: 'توحيد العبادة' }] }
  });
  const result = await search.search('التوحيد', fetchImpl);
  assert.equal(result.short, false);
  const lectures = result.sections.find((section) => section.key === 'lectures');
  const topics = result.sections.find((section) => section.key === 'topics');
  const books = result.sections.find((section) => section.key === 'books');
  assert.equal(lectures.total, 1);
  assert.equal(topics.total, 1);
  assert.equal(books.total, 0);
});

test('a one-letter query is refused instead of searching everything', async () => {
  const result = await search.search('ا', fakeFetch({}));
  assert.equal(result.short, true);
  assert.deepEqual(result.sections, []);
});
