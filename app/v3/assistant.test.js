const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const A = require('./assistant.js');
const { readPage } = require('../page-source.js');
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
  const html = readPage(path.join(__dirname, 'index.html'));
  assert.match(html, /assistant\.js\?v=/);
  assert.match(html, /id="assistForm"/);
  const src = fs.readFileSync(path.join(__dirname, 'assistant.js'), 'utf8');
  assert.doesNotMatch(src, /openai|gemini|anthropic|api[_-]?key|Authorization/i);
  const fetched = [...src.matchAll(/fetchJson\('([^']+)'\)/g)].map((m) => m[1]);
  fetched.forEach((u) => assert.match(u, /^\//));
});
test('prefixed article: بالتوحيد والصلاة للصلاة فالصلاة وبالتوحيد reduce to the bare word', () => {
  assert.deepEqual(A.tokens('بالتوحيد'), A.tokens('التوحيد'));
  assert.deepEqual(A.tokens('والصلاة'), A.tokens('الصلاة'));
  assert.deepEqual(A.tokens('للصلاة'), A.tokens('الصلاة'));
  assert.deepEqual(A.tokens('فالصلاة'), A.tokens('الصلاة'));
  assert.deepEqual(A.tokens('وبالتوحيد'), A.tokens('التوحيد'));
});
test('stem change does not touch ordinary words', () => {
  ['بالله', 'فقه', 'علم', 'لغة', 'وفاة', 'بلد'].forEach((w) => assert.equal(A.tokens(w).length, 1));
  assert.deepEqual(A.tokens('فقه'), ['فقه']);
});
test('questions with prefixed words find the book', () => {
  const idx2 = A.buildIndex({ books: [{ title: 'كتاب التوحيد', parts: [{ file: '/x.pdf' }] }, { title: 'فضل الصلاة', parts: [{ file: '/y.pdf' }] }] });
  ['بالتوحيد', 'والصلاة', 'للصلاة', 'التوحيد', 'الصلاة'].forEach((q) => assert.equal(A.answer(q, idx2).found, true, q));
});
test('Telegram channel items are not used by the assistant', () => {
  const idx3 = A.buildIndex({ telegram: { items: [{ title: 'ملف تجريبي', url: 'https://t.me/x/1', type: 'book' }] } });
  assert.equal(idx3.length, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, 'assistant.js'), 'utf8'), /fetchJson\('\/api\/telegram-library'\)/);
});

test('prefixed and plain article forms stem the same and find the same items', () => {
  assert.deepEqual(A.tokens('والكفارات'), A.tokens('الكفارات'));
  assert.deepEqual(A.tokens('الكفارات'), ['كفارات']);
  const idx3 = A.buildIndex({ books: [{ id: 'k1', title: 'كتاب الكفارات', parts: [{ file: '/x.pdf' }] }, { id: 'k2', title: 'فضل الصلاة', parts: [{ file: '/y.pdf' }] }] });
  assert.equal(A.answer('الكفارات', idx3).found, true);
  assert.equal(A.answer('والكفارات', idx3).found, true);
  assert.equal(JSON.stringify(A.answer('والكفارات', idx3)), JSON.stringify(A.answer('الكفارات', idx3)));
});
test('book results open the in-site reader, not the raw PDF', () => {
  const idx3 = A.buildIndex({ books: [{ id: 'k1', title: 'كتاب الكفارات', parts: [{ file: '/books/k1-part-1.pdf' }] }] });
  const s = JSON.stringify(idx3);
  assert.match(s, /\/books-reader\.html\?id=k1/);
  assert.doesNotMatch(s, /k1-part-1\.pdf/);
});

/* The live bug of Dec 5: the assistant read only the latest ~15 channel videos, so lessons
   that exist in the archive were reported as "not found". These cover the full archive,
   the released audio majalis, the per-lesson links and the de-duplication. */
const channelArchive = {
  series: [{ id: 'bukhari', name: 'قراءة وشرح صحيح البخاري' }, { id: 'muslim', name: 'قراءة وشرح صحيح مسلم' }],
  items: [
    { id: 'aaaaaaaaaaa', title: 'مجلس قراءة وشرح صحيح البخاري 147', series: 'bukhari', episode: 147, published: '2026-11-20T00:00:00Z', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' },
    { id: 'bbbbbbbbbbb', title: 'محاضرة في موسوعة علم أم المؤمنين عائشة رضي الله عنها', series: '', episode: null, published: '2026-12-04T00:00:00Z', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb' }
  ]
};
const audioArchive = {
  published: true,
  collections: [{ id: 'muslim', title: 'صحيح مسلم', order: 2 }, { id: 'draft', title: 'مسودة', order: 99, hidden: true }],
  items: [
    { release: true, file: 'majlis-005.mp3', title: 'مجلس صحيح مسلم رقم 71 · استراحة أهل الأثر', collection: 'muslim', group: 'مجلس قراءة صحيح مسلم', number: 71 },
    { release: true, file: 'draft-001.mp3', title: 'عنوان غير واضح', collection: 'draft' }
  ]
};

test('the full channel archive is searchable, not only the latest videos', () => {
  const latestOnly = A.buildIndex({ youtube: { items: [{ title: 'محاضرة في موسوعة علم أم المؤمنين عائشة رضي الله عنها', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb' }] } });
  assert.equal(A.answer('صحيح البخاري', latestOnly).found, false);
  const full = A.buildIndex({ youtubeArchive: channelArchive });
  const r = A.answer('صحيح البخاري', full);
  assert.equal(r.found, true);
  assert.ok(r.sources.some((s) => s.url === 'https://www.youtube.com/watch?v=aaaaaaaaaaa'));
  assert.ok(r.sources.some((s) => s.label === 'قراءة وشرح صحيح البخاري'));
});

test('released audio majalis are searchable and hidden collections stay out', () => {
  const idxAudio = A.buildIndex({ audio: audioArchive });
  const r = A.answer('صحيح مسلم', idxAudio);
  assert.equal(r.found, true);
  assert.ok(r.sources.some((s) => s.url === '/audio/majlis-005.mp3'));
  assert.ok(r.sources.some((s) => s.kind === 'صوت'));
  assert.equal(idxAudio.some((i) => i.url === '/audio/draft-001.mp3'), false);
});

test('lesson pages are used when the site serves them, YouTube until then', () => {
  const plain = A.buildIndex({ youtubeArchive: channelArchive });
  assert.ok(plain.some((i) => i.url === 'https://www.youtube.com/watch?v=aaaaaaaaaaa'));
  const withLessons = A.buildIndex({ youtubeArchive: channelArchive }, { lessonPages: true });
  assert.ok(withLessons.some((i) => i.url === '/v3/lesson/youtube-aaaaaaaaaaa'));
  assert.equal(withLessons.some((i) => i.url === 'https://www.youtube.com/watch?v=aaaaaaaaaaa'), false);
});

test('one video listed by two sources appears once', () => {
  const idxOnce = A.buildIndex({ youtubeArchive: channelArchive, youtube: { items: [{ title: 'مجلس قراءة وشرح صحيح البخاري 147', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' }] } });
  assert.equal(idxOnce.filter((i) => i.url === 'https://www.youtube.com/watch?v=aaaaaaaaaaa').length, 1);
});

test('the assistant asks for the full archive and the audio list, and probes the lesson route', () => {
  const src = fs.readFileSync(path.join(__dirname, 'assistant.js'), 'utf8');
  assert.match(src, /fetchJson\('\/api\/youtube-archive'\)/);
  assert.match(src, /fetchJson\('\/v3\/archive-audio.json'\)/);
  assert.match(src, /\/v3\/lesson\/youtube-/);
  assert.match(src, /method: 'HEAD'/);
});

/* Live check Dec 5: the same lesson is uploaded to the channel twice under one title, so the
   results list showed «إحتفالية تسليم إجازات صحيح البخاري» and «مجلس قراءة صحيح البخاري 147»
   each twice. One row per item, and the row kept links to the site when a site link exists. */
const twiceUploaded = {
  series: [{ id: 'bukhari', name: 'قراءة وشرح صحيح البخاري' }],
  items: [
    { id: 'ap3g9dVv1_0', title: 'إحتفالية تسليم إجازات صحيح البخاري', series: 'bukhari', url: 'https://www.youtube.com/watch?v=ap3g9dVv1_0' },
    { id: 'FDGNvaAh7R0', title: 'إحتفالية تسليم إجازات صحيح البخاري', series: 'bukhari', url: 'https://www.youtube.com/watch?v=FDGNvaAh7R0' },
    { id: 'LzZ4qIDRWJY', title: 'مجلس قراءة صحيح البخاري 147', series: 'bukhari', url: 'https://www.youtube.com/watch?v=LzZ4qIDRWJY' },
    { id: 'rsfw3LjJbS4', title: 'مجلس قراءة صحيح البخاري 147', series: 'bukhari', url: 'https://www.youtube.com/watch?v=rsfw3LjJbS4' }
  ]
};

test('a lesson uploaded twice under one title is listed once', () => {
  const idxDup = A.buildIndex({ youtubeArchive: twiceUploaded });
  assert.equal(idxDup.length, 2);
  ['إحتفالية تسليم إجازات صحيح البخاري', 'مجلس قراءة صحيح البخاري 147'].forEach((q) => {
    const titles = A.answer(q, idxDup).sources.map((s) => s.title);
    assert.equal(new Set(titles).size, titles.length, q);
    assert.equal(titles.filter((t) => t === q).length, 1, q);
  });
});

test('answer never returns two rows with the same title, even from a hand-built index', () => {
  const index = [
    { title: 'مجلس قراءة صحيح البخاري 147', url: 'https://www.youtube.com/watch?v=LzZ4qIDRWJY', kind: 'فيديو', label: 'x', text: 'مجلس قراءة صحيح البخاري 147' },
    { title: 'مجلس قراءة صحيح البخاري 147', url: 'https://www.youtube.com/watch?v=rsfw3LjJbS4', kind: 'فيديو', label: 'x', text: 'مجلس قراءة صحيح البخاري 147' },
    { title: 'مجلس قراءة صحيح البخاري 142', url: 'https://www.youtube.com/watch?v=4g8ONu5OsZk', kind: 'فيديو', label: 'x', text: 'مجلس قراءة صحيح البخاري 142' }
  ];
  const r = A.answer('صحيح البخاري', index);
  const titles = r.sources.map((s) => s.title);
  assert.equal(new Set(titles).size, titles.length);
  assert.equal(r.sources.length, 2);
});

test('the row kept for a duplicated title is the one that stays on the site', () => {
  const curated = { subjects: [{ id: 's1', title: 'الحديث', lessons: [{ id: 'l1', title: 'مجلس قراءة صحيح البخاري 147', resources: [{ type: 'video', title: 'مجلس قراءة صحيح البخاري 147', url: 'https://www.youtube.com/watch?v=curated1111' }] }] }] };
  const idxMix = A.buildIndex({ archive: curated, youtubeArchive: twiceUploaded }, { lessonPages: true });
  const row = idxMix.filter((i) => i.title === 'مجلس قراءة صحيح البخاري 147');
  assert.equal(row.length, 1);
  assert.match(row[0].url, /^\/v3\/lesson\/youtube-/);
});
