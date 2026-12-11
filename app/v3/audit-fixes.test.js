const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const A = require('./assistant.js');
const AP = require('./audio-preview.js');
const { readPage } = require('../page-source');

test('live button points at the recordings channel', () => {
  const s = fs.readFileSync(path.join(__dirname, 'live-now.js'), 'utf8');
  assert.match(s, /https:\/\/t\.me\/horaseosona'/);
  assert.doesNotMatch(s, /horaselsona96/);
});

test('stem: article forms agree, plain words are untouched, والد keeps its و', () => {
  const t = (w) => A.tokens(w)[0];
  assert.equal(t('الكفارات'), 'كفارات');
  assert.equal(t('والكفارات'), 'كفارات');
  assert.equal(t('كفارات'), 'كفارات');
  assert.equal(t('والدين'), 'والدين');
  assert.equal(t('الوالدين'), 'والدين');
  assert.equal(t('الدين'), 'دين');
  assert.notEqual(t('والدين'), t('الدين'));
});

test('search: every form of the kaffarat word finds the same book', () => {
  const idx = A.buildIndex({ books: [
    { id: 'k1', title: 'كتاب الكفارات', parts: [{ file: '/a.pdf' }] },
    { id: 'k2', title: 'فضل الصلاة', parts: [{ file: '/b.pdf' }] }
  ] });
  ['الكفارات', 'والكفارات', 'كفارات'].forEach((q) => {
    const r = A.answer(q, idx);
    assert.equal(r.found, true, q);
    assert.deepEqual(r.sources.map((x) => x.title), ['كتاب الكفارات'], q);
  });
});

test('search: والدين finds parents material and not the religion book', () => {
  const idx = A.buildIndex({ books: [
    { id: 'p1', title: 'بر الوالدين', parts: [{ file: '/p.pdf' }] },
    { id: 'd1', title: 'أصول الدين', parts: [{ file: '/d.pdf' }] }
  ] });
  ['والدين', 'الوالدين'].forEach((q) => {
    const r = A.answer(q, idx);
    assert.deepEqual(r.sources.map((x) => x.title), ['بر الوالدين'], q);
  });
  assert.deepEqual(A.answer('الدين', idx).sources.map((x) => x.title), ['أصول الدين']);
});

test('search: book results link to the in-site reader', () => {
  const idx = A.buildIndex({ books: [{ id: 'k1', title: 'كتاب الكفارات', parts: [{ file: '/books/k1.pdf' }] }] });
  assert.equal(idx[0].url, '/books-reader.html?id=k1');
});

test('audio list: one request however many times the section is opened', async () => {
  let fetched = 0, rendered = 0;
  const load = AP.makeLazyLoader(async () => { fetched++; return { items: [1] }; }, { start() {}, done() { rendered++; return true; }, fail() {} });
  assert.equal(fetched, 0, 'nothing is fetched before the first open');
  load(); load(); load();
  await new Promise((r) => setTimeout(r, 10));
  load();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetched, 1);
  assert.equal(rendered, 1);
});

test('audio list: a failed or empty answer can be retried on the next open', async () => {
  let fetched = 0, failed = 0;
  const load = AP.makeLazyLoader(async () => { fetched++; if (fetched === 1) throw new Error('x'); return { items: [] }; }, { start() {}, done() { return false; }, fail() { failed++; } });
  load();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(failed, 1);
  load();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetched, 2);
  load();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetched, 3, 'empty answer is not final either');
});

test('audio list reads the site’s own audio index, not Telegram', () => {
  assert.equal(AP.AUDIO_URL, '/v3/archive-audio.json');
});

test('OneSignal: concurrent calls add one script, and a failed script is removed before the retry', async () => {
  const added = [];
  const doc = { readyState: 'complete', getElementById: () => null, addEventListener() {}, createElement: () => ({ setAttribute() {}, parentNode: null }), head: { appendChild(el) { el.parentNode = doc.head; added.push(el); }, removeChild(el) { el.parentNode = null; added.splice(added.indexOf(el), 1); } } };
  const prev = { document: global.document, id: global.AHL_ONESIGNAL_APP_ID, nav: Object.getOwnPropertyDescriptor(global, 'navigator') };
  global.document = doc;
  delete global.__ahlOsPromise; delete global.__ahlOsLoaded;
  delete require.cache[require.resolve('./push.js')];
  const P = require('./push.js');
  try {
    const a = P.loadSdk(), b = P.loadSdk();
    assert.equal(added.length, 1, 'two concurrent calls, one script');
    const first = added[0];
    first.onerror();
    await assert.rejects(a);
    await b.catch(() => {});
    assert.equal(added.length, 0, 'failed script element is removed');
    const c = P.loadSdk();
    assert.equal(added.length, 1, 'retry adds exactly one script');
    assert.notEqual(added[0], first);
    added[0].onload();
    await c;
    assert.equal(P.loadSdk(), global.__ahlOsPromise);
    assert.equal(added.length, 1);
  } finally {
    if (prev.document === undefined) delete global.document; else global.document = prev.document;
    delete global.__ahlOsPromise; delete global.__ahlOsLoaded;
  }
});

test('Search Console verification tag is in the head of /v3/ only, not in the legal pages', () => {
  const read = (f) => readPage(path.join(__dirname, f));
  const tag = '<meta name="google-site-verification" content="3WmdEXww4fvFgJbJudDQi6TNPHqFNrZ0HfjLHl3Ob8U" />';
  const idx = read('index.html');
  const head = idx.slice(idx.indexOf('<head>'), idx.indexOf('</head>'));
  assert.ok(head.includes(tag));
  assert.equal(idx.split('google-site-verification').length - 1, 1);
  ['about.html', 'contact.html', 'terms.html', 'privacy.html', 'refund.html'].forEach((f) => assert.doesNotMatch(read(f), /google-site-verification/, f));
});
