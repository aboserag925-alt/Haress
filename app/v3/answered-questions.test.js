'use strict';
/* «الأسئلة والأجوبة»: العرض العام يقرأ أربعة حقول فقط، ولا يعرض أي بيانات عن السائل. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const answered = require('./answered-questions.js');

const root = __dirname;
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const routes = fs.readFileSync(path.join(root, 'routes.js'), 'utf8');
const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');

test('the four categories are the ones the Worker and the panel use', () => {
  assert.deepEqual(answered.CATEGORIES.map((entry) => entry.slug), ['worship', 'transactions', 'creed', 'family']);
  assert.deepEqual(answered.CATEGORIES.map((entry) => entry.label), ['عبادات', 'معاملات', 'عقيدة', 'أسرة']);
  assert.equal(answered.categoryLabel('creed'), 'عقيدة');
  assert.equal(answered.categoryLabel('fiqh'), '');
});

test('a published row keeps only the four public fields, whatever else the response carries', () => {
  const items = answered.normalizeItems({
    items: [
      { id: 'a', question: ' ما حكم الوتر؟ ', answer: ' سنة. ', category: 'worship', publishedAt: '2026-12-12T09:00:00Z', contact: 'leak@example.com', email: 'x@y.z' },
      { id: 'b', question: 'سؤال', answer: 'جواب', category: 'fiqh' },
      { id: 'c', question: '   ', answer: 'جواب' },
      { id: 'd', question: 'سؤال', answer: '' },
      null
    ]
  });
  assert.deepEqual(items, [
    { id: 'a', question: 'ما حكم الوتر؟', answer: 'سنة.', category: 'worship', publishedAt: '2026-12-12T09:00:00Z' },
    { id: 'b', question: 'سؤال', answer: 'جواب', category: '', publishedAt: '' }
  ]);
  assert.equal(Object.keys(items[0]).sort().join(','), 'answer,category,id,publishedAt,question');
  assert.deepEqual(answered.normalizeItems(null), []);
  assert.deepEqual(answered.normalizeItems({ items: 'nope' }), []);
});

test('filtering and counting stay inside the four categories', () => {
  const items = answered.normalizeItems({ items: [
    { id: '1', question: 'سؤال أول', answer: 'جواب', category: 'worship' },
    { id: '2', question: 'سؤال ثانٍ', answer: 'جواب', category: 'creed' },
    { id: '3', question: 'سؤال ثالث', answer: 'جواب', category: 'creed' }
  ] });
  assert.equal(answered.filterByCategory(items, answered.ALL).length, 3);
  assert.deepEqual(answered.filterByCategory(items, 'creed').map((item) => item.id), ['2', '3']);
  assert.deepEqual(answered.filterByCategory(items, 'family'), []);
  assert.deepEqual(answered.countByCategory(items), { all: 3, worship: 1, transactions: 0, creed: 2, family: 0 });
});

test('a published date is shown in Arabic, and a bad one is dropped instead of printed', () => {
  assert.match(answered.formatDate('2026-12-12T09:00:00Z'), /ديسمبر/);
  assert.equal(answered.formatDate(''), '');
  assert.equal(answered.formatDate('not-a-date'), '');
});

test('the page carries the answered scene, the category select, the optional contact field and the link', () => {
  assert.match(page, /<section id="answered"[^>]*hidden/);
  assert.match(page, /id="answeredFilters"[^>]*aria-label="التصنيف"/);
  assert.match(page, /id="answeredStatus"[^>]*role="status"/);
  assert.match(page, /id="answeredItems"/);
  assert.match(page, /id="questionCategory"/);
  for (const value of ['worship', 'transactions', 'creed', 'family']) {
    assert.match(page, new RegExp('<option value="' + value + '">'), 'category option ' + value);
  }
  assert.match(page, /<option value="" selected>اختر التصنيف<\/option>/);
  assert.match(runtime, /if\(!category\)\{status\('qm','اختر تصنيف السؤال/);
  assert.match(page, /id="questionContact"[^>]*maxlength="120"/);
  assert.match(page, /id="questionContact"[^>]*placeholder="بريدك الإلكتروني أو حسابك على تليجرام"/);
  assert.match(page, /data-v3-target="answered"/);
  assert.match(page, /<script defer src="\/v3\/answered-questions\.js\?v=/);
  /* الوسيلة اختيارية: لا required على خانتها ولا على التصنيف. */
  assert.doesNotMatch(page, /id="questionContact"[^>]*required/);
});

test('the answered page has its own address and opens its own scene', () => {
  assert.match(routes, /\['answered', '\/v3\/questions\/answered', 'الأسئلة والأجوبة'\]/);
  assert.match(runtime, /'q','answered','about'/);
  assert.match(runtime, /if \(id === 'answered' && window\.HaressAnswered\) window\.HaressAnswered\.open\(\);/);
});

test('the form sends the category and the optional contact with the question', () => {
  assert.match(runtime, /var category=\$\('questionCategory'\)\?\$\('questionCategory'\)\.value:''/);
  assert.match(runtime, /var contact=\$\('questionContact'\)\?\$\('questionContact'\)\.value\.trim\(\):''/);
  assert.match(runtime, /if\(category\) payload\.category=category; if\(contact\) payload\.contact=contact;/);
  assert.match(runtime, /contact\.length>120/);
});

test('the answered list is read once from the public route and filtered in the browser', () => {
  const source = fs.readFileSync(path.join(root, 'answered-questions.js'), 'utf8');
  assert.match(source, /fetch\(apiBase\(\) \+ '\/api\/answered-questions'/);
  assert.match(source, /if \(state\.loaded\) \{ buildFilters\(filters\); paint\(\); return; \}/);
  assert.match(source, /textContent = item\.question/);
  assert.match(source, /textContent = item\.answer/);
  /* النص يُكتب بـtextContent لا HTML، فلا يدخل وسم من قاعدة البيانات إلى الصفحة. */
  assert.doesNotMatch(source, /innerHTML/);
});
