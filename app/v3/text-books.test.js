'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { readPage } = require('../page-source.js');
const list = fs.readFileSync(path.join(__dirname, 'text-books.js'), 'utf8');
const reader = fs.readFileSync(path.join(__dirname, 'text-reader.js'), 'utf8');
const html = readPage(path.join(__dirname, 'index.html'));

/* ---- الصفحة تحمل مكانًا للرسالة وزر المحاولة، ولا قسم يختفي بلا تفسير ---- */
test('the text-books list shows what the build produced and never hides without a message', () => {
  assert.match(list, /\/v3\/texts\/index\.json/);
  assert.match(list, /لا توجد كتب منشورة حاليًا/);
  assert.match(list, /تعذّر تحميل الكتب/);
  assert.match(list, /id = 'textBooksStatus'/);
  assert.match(list, /setAttribute\('role', 'status'\)/);
  assert.match(list, /id = 'textBooksRetry'/);
  assert.match(html, /id="textBooksSection"[^>]*hidden/);
  assert.doesNotMatch(list, /if \(!books\.length\) return;/, 'an empty index no longer leaves the section silently hidden');
});

test('the Shia collection has its own library section, apart from the text books list', () => {
  assert.match(html, /id="shiaBooksSection"[^>]*hidden/);
  assert.match(html, /id="shiaBooksHeading">المكتبة الشيعية</);
  assert.match(list, /b\.section !== 'shia'/, 'the text books list keeps the Shia books out');
  const shia = fs.readFileSync(path.join(__dirname, 'shia-library.js'), 'utf8');
  assert.match(shia, /\.section === 'shia'/);
  assert.match(shia, /لا توجد كتب منشورة حاليًا/);
  assert.match(shia, /تعذّر تحميل الكتب/);
  assert.match(shia, /setRetry\(true\)/);
  assert.match(shia, /id = 'shiaRetry'/);
  assert.doesNotMatch(shia, /section\.hidden = true/, 'the Shia section is never hidden without a message either');
});

test('both library sections say they are free and separate from the paid sections', () => {
  assert.match(html, /المكتبة الرقمية مجانية بالكامل،(?:<span[^>]*>)?\s*ومنفصلة عن الأقسام المدفوعة/);
  assert.match(html, /مجانية مثل بقية المكتبة(?:<span[^>]*>)?\s*، ومنفصلة عن الأقسام المدفوعة/);
  assert.match(reader, /هذه المكتبة مجانية ومنفصلة عن الأقسام المدفوعة/);
});

test('the reader renders text with textContent only and sanitises the book id', () => {
  assert.doesNotMatch(reader, /innerHTML/);
  assert.match(reader, /replace\(\/\[\^a-z0-9-\]\/g, ''\)/);
});

/* ---- الحالات الثلاث في المتصفح: فهرس فاضي، فشل تحميل، ثم نجاح بعد «جرّب تاني» ---- */
function fakeNode(tag) {
  return {
    tagName: tag,
    children: [],
    className: '',
    textContent: '',
    href: '',
    hidden: false,
    listeners: {},
    appendChild(child) { this.children.push(child); return child; },
    append(...items) { items.forEach((item) => this.children.push(item)); },
    replaceChildren(...items) { this.children = items.slice(); },
    insertBefore(node) { this.children.push(node); return node; },
    setAttribute(name, value) { (this.attributes = this.attributes || {})[name] = value; },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    querySelectorAll() { return []; }
  };
}

function fakePage() {
  const nodes = {
    textBooksSection: fakeNode('section'),
    textBookItems: fakeNode('div'),
    textBookSearch: Object.assign(fakeNode('input'), { value: '' }),
    librarySearch: Object.assign(fakeNode('input'), { value: '' }),
    libraryCategoryFilter: Object.assign(fakeNode('select'), { value: 'all' }),
    librarySheikhFilter: Object.assign(fakeNode('select'), { value: 'all' }),
    librarySort: Object.assign(fakeNode('select'), { value: 'newest' })
  };
  nodes.textBooksSection.hidden = true;
  function findById(root, id) {
    if (!root) return null;
    if (root.id === id) return root;
    for (const child of root.children) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  }
  return {
    nodes,
    document: { getElementById: (id) => nodes[id] || findById(nodes.textBooksSection, id), createElement: (tag) => fakeNode(tag) }
  };
}

function boot(responses) {
  const page = fakePage();
  const calls = [];
  const fetch = (url) => {
    calls.push(url);
    const next = responses.length ? responses.shift() : { error: true };
    if (next.error) return Promise.reject(new Error('network'));
    return Promise.resolve({ ok: next.ok !== false, json: () => Promise.resolve(next.body) });
  };
  const sandbox = { document: page.document, window: {}, fetch, AbortSignal: { timeout: () => null }, console };
  vm.runInNewContext(list, sandbox);
  return { page, calls };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const emptyIndex = { body: { sections: [{ id: 'hadith', title: 'الحديث والسنة' }], books: [] } };
const indexWithBooks = {
  body: {
    sections: [{ id: 'hadith', title: 'الحديث والسنة' }],
    books: [{ id: 'sahih-bukhari', title: 'صحيح البخاري', author: 'البخاري', section: 'hadith', chunks: 120 }]
  }
};

test('an empty index shows the section with «لا توجد كتب منشورة حاليًا» and no retry button', async () => {
  const { page } = boot([emptyIndex]);
  await flush();
  assert.equal(page.nodes.textBooksSection.hidden, false, 'the section is visible even with no books');
  assert.equal(page.document.getElementById('textBooksStatus').textContent, 'لا توجد كتب منشورة حاليًا.');
  assert.equal(page.document.getElementById('textBooksRetry').hidden, true);
  assert.equal(page.nodes.textBookItems.children.length, 0);
});

test('a failed index shows «تعذّر تحميل الكتب» with a retry that loads the books', async () => {
  const { page, calls } = boot([{ error: true }, indexWithBooks]);
  await flush();
  assert.equal(page.nodes.textBooksSection.hidden, false, 'the section is visible even when the load failed');
  assert.equal(page.document.getElementById('textBooksStatus').textContent, 'تعذّر تحميل الكتب. تحقّق من اتصالك ثم أعد المحاولة.');
  assert.equal(page.document.getElementById('textBooksRetry').hidden, false, 'the retry button is offered');
  assert.equal(calls.length, 1);

  page.document.getElementById('textBooksRetry').listeners.click();
  await flush();
  await flush();

  assert.equal(calls.length, 2, 'the retry asks for the index again');
  assert.equal(page.document.getElementById('textBooksRetry').hidden, true);
  assert.equal(page.document.getElementById('textBooksStatus').textContent, '');
  const grid = page.nodes.textBookItems.children.find((child) => child.className === 'editorial-library');
  assert.ok(grid, 'the books are rendered after a successful retry');
  assert.equal(grid.children.length, 1);
});

test('invalid index and wholly invalid records offer retry', async () => {
  for (const body of [{}, { books: null }, { books: [null, { id: 'bad!', title: 'Bad', chunks: 1 }] }]) {
    const { page } = boot([{ body }]);
    await flush();
    assert.match(page.document.getElementById('textBooksStatus').textContent, /تعذّر تحميل الكتب/);
    assert.equal(page.document.getElementById('textBooksRetry').hidden, false);
  }
});
test('mixed records preserve valid books', async () => {
  const { page } = boot([{ body: { books: [null, ...indexWithBooks.body.books] } }]);
  await flush();
  assert.equal(page.document.getElementById('textBooksStatus').textContent, '');
  assert.equal(page.nodes.textBookItems.children[0].children.length, 1);
});
test('category without matches is not an empty library', async () => {
  const { page } = boot([indexWithBooks]);
  page.nodes.libraryCategoryFilter.value = 'fiqh';
  await flush();
  assert.match(page.document.getElementById('textBooksStatus').textContent, /تطابق البحث أو التصفية/);
  assert.equal(page.document.getElementById('textBooksRetry').hidden, true);
  page.nodes.libraryCategoryFilter.value = 'all';
  page.nodes.textBookSearch.listeners.input();
  assert.equal(page.document.getElementById('textBooksStatus').textContent, '');
});
test('Shia-only index is empty for the separate text books section', async () => {
  const { page } = boot([{ body: { books: [{ ...indexWithBooks.body.books[0], section: 'shia' }] } }]);
  await flush();
  assert.equal(page.document.getElementById('textBooksStatus').textContent, 'لا توجد كتب منشورة حاليًا.');
});
