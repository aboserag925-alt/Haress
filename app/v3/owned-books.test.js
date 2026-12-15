'use strict';
// «كتبي» قائمة كتب، لا بوابة تحقق. الحساب الجديد بلا كتب، والزائر: حالة فاضية برسالة واضحة.
// المضيف الذي لا يقدّم خدمة الكتب (503/404): القسم كله يختفي، فلا رسالة ولا زر تحديث.
// الخطأ يبقى للعطل الحقيقي وحده.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { readPage } = require('../page-source.js');

const source = fs.readFileSync(path.join(__dirname, 'owned-books.js'), 'utf8');
const html = readPage(path.join(__dirname, 'index.html'));

const EMPTY = 'لا توجد كتب مفتوحة لحسابك حتى الآن.';
const SIGNED_OUT = 'سجّل الدخول لعرض كتب حسابك.';
const book = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function element(tag) {
  return {
    tagName: tag, children: [], textContent: '', hidden: false, disabled: false,
    href: '', type: '', target: '', rel: '',
    append(...items) { this.children.push(...items); },
    replaceChildren() { this.children = []; },
    addEventListener() {},
    hasAttribute(name) { return name === 'href' ? Boolean(this.href) : false; },
    setAttribute() {}
  };
}

function boot(...answers) {
  const els = new Map();
  const get = id => { if (!els.has(id)) els.set(id, element(id)); return els.get(id); };
  const document = {
    getElementById: get,
    createElement: tag => element(tag),
    createTextNode: text => ({ text }),
    documentElement: { getAttribute: () => null }
  };
  const window = { addEventListener() {}, ahlAuth: { getAccessToken: async () => 'session-token' } };
  const calls = [];
  const queue = answers.length ? answers.slice() : [reply(200, { items: [] })];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return (queue.length > 1 ? queue.shift() : queue[0])();
  };
  vm.runInNewContext(source, { document, window, fetch, URL, Set, console });
  return { els, window, calls };
}

const reply = (status, body) => () => ({
  status, ok: status >= 200 && status < 300, json: async () => body
});

test('the panel keeps the ids the page and the runtime use', () => {
  for (const id of ['ownedBooksPanel', 'ownedBooksHeading', 'ownedBooksStatus', 'refreshOwnedBooks', 'ownedBookItems']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  assert.match(html, /<script defer src="\/v3\/owned-books\.js\?v=[\w-]+"><\/script>/);
});

test('an account with no granted books sees an empty list with a clear message, not an error', async () => {
  const app = boot(reply(200, { items: [] }));
  await app.window.HaressOwnedBooks.onAuth({ id: 'user-without-books' });
  assert.equal(app.els.get('ownedBooksStatus').textContent, EMPTY);
  assert.equal(app.els.get('ownedBooksPanel').hidden, false);
  assert.deepEqual(app.els.get('ownedBookItems').children, []);
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].url, '/api/member/books');
  assert.equal(app.calls[0].init.headers.Authorization, 'Bearer session-token');
});

test('a host where the books service is off hides the whole section instead of explaining it', async () => {
  for (const status of [503, 404]) {
    const app = boot(reply(status, { error: 'الكتب المحمية غير متاحة حاليًا.' }));
    await app.window.HaressOwnedBooks.onAuth({ id: 'user-without-books' });
    const panel = app.els.get('ownedBooksPanel');
    assert.equal(panel.hidden, true, 'section should be hidden on ' + status);
    assert.equal(app.els.get('ownedBooksStatus').textContent, '');
    assert.deepEqual(app.els.get('ownedBookItems').children, []);
    assert.doesNotMatch(source, /تعذّر التحقق من كتب حسابك/);
  }
});

test('once hidden, signing out does not flash the section back', async () => {
  const app = boot(reply(503, {}));
  await app.window.HaressOwnedBooks.onAuth({ id: 'user-without-books' });
  const panel = app.els.get('ownedBooksPanel');
  assert.equal(panel.hidden, true);
  await app.window.HaressOwnedBooks.onAuth(null);
  assert.equal(panel.hidden, true);
});

test('the section comes back as soon as the books service answers', async () => {
  const app = boot(reply(503, {}), reply(200, { items: [{ id: book, title: 'كتاب تجريبي' }] }));
  const panel = app.els.get('ownedBooksPanel');
  await app.window.HaressOwnedBooks.onAuth({ id: 'member' });
  assert.equal(panel.hidden, true);
  await app.window.HaressOwnedBooks.onAuth({ id: 'another-member' });
  assert.equal(panel.hidden, false);
  assert.equal(app.els.get('ownedBookItems').children.length, 1);
});

test('an expired session asks for sign-in instead of blaming the account', async () => {
  const app = boot(reply(401, { error: 'سجّل الدخول لعرض كتبك.' }));
  await app.window.HaressOwnedBooks.onAuth({ id: 'user-without-books' });
  assert.equal(app.els.get('ownedBooksStatus').textContent, SIGNED_OUT);
  assert.equal(app.els.get('ownedBooksPanel').hidden, false);
  assert.doesNotMatch(app.els.get('ownedBooksStatus').textContent, /تعذّر/);
});

test('a signed-out visitor asks for sign-in and never calls the books endpoint', async () => {
  const app = boot(reply(200, { items: [] }));
  await app.window.HaressOwnedBooks.onAuth({ id: 'user-without-books' });
  const afterSignIn = app.calls.length;
  await app.window.HaressOwnedBooks.onAuth(null);
  assert.equal(app.els.get('ownedBooksStatus').textContent, SIGNED_OUT);
  assert.equal(app.els.get('ownedBooksPanel').hidden, false);
  assert.equal(app.calls.length, afterSignIn);
});

test('granted books are listed, and rows that are not real books do not hide the list', async () => {
  const app = boot(reply(200, { items: [
    { id: book, title: 'كتاب تجريبي' },
    { id: 'not-a-book', title: 'صف غير صالح' }
  ] }));
  await app.window.HaressOwnedBooks.onAuth({ id: 'member' });
  const rows = app.els.get('ownedBookItems').children;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].children[0].textContent, 'كتاب تجريبي');
  assert.equal(app.els.get('ownedBooksStatus').textContent, '');
});

test('only a real upstream failure asks the reader to retry', async () => {
  const app = boot(reply(500, { error: 'internal' }));
  await app.window.HaressOwnedBooks.onAuth({ id: 'member' });
  const message = app.els.get('ownedBooksStatus').textContent;
  assert.match(message, /تعذّر تحميل كتبك/);
  assert.match(message, /تحديث كتبي/);
  assert.equal(app.els.get('ownedBooksPanel').hidden, false);
});
