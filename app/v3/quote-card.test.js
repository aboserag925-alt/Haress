'use strict';

/* اختبارات صيغة «الموقف»: صفحة مطبوعة إن وُجدت، و«موضع في النص» إن لم توجد،
   وقولٌ لا يُنسب إلا بنصٍّ حرفيّ وقائلٍ وكتابٍ وموضع. */

const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('./quote-card.js');

test('رقم الصفحة يُعرض من علامة المصدر فقط، وبلا اختراع', () => {
  assert.equal(Q.formatPage('1:6'), 'ج ١ / ص ٦');
  assert.equal(Q.formatPage({ volume: 2, page: 45 }), 'ج ٢ / ص ٤٥');
  /* كتاب بلا أجزاء: علامة الجزء صفر، فتُعرض الصفحة وحدها. */
  assert.equal(Q.formatPage('0:17'), 'ص ١٧');
  /* علامة صفرية أو ناقصة: لا رقم صفحة أصلًا. */
  assert.equal(Q.formatPage('0:0'), '');
  assert.equal(Q.formatPage(''), '');
  assert.equal(Q.formatPage(undefined), '');
  assert.equal(Q.formatPage('بلا رقم'), '');
});

test('الموضع: صفحة مطبوعة أولًا، وإلا «موضع في النص» بالجزء والمقطع', () => {
  const withPage = Q.position({ page: '1:6', chunk: 3 });
  assert.equal(withPage.kind, 'page');
  assert.equal(withPage.label, 'ج ١ / ص ٦');

  const withoutPage = Q.position({ page: '0:0', chunk: 3, segment: 12, offset: 140 });
  assert.equal(withoutPage.kind, 'text');
  assert.equal(withoutPage.label, Q.NO_PAGE);
  assert.equal(withoutPage.detail, 'الجزء ٣ من نصّ القارئ، المقطع ١٢، عند الحرف ١٤٠');

  const bare = Q.position({});
  assert.equal(bare.kind, 'text');
  assert.equal(bare.detail, '');
});

test('علامة الصفحة المنسّقة من بحث المكتبة تُقرأ صفحةً مطبوعة', () => {
  const fromSearch = Q.position({ page: 'ج ١ / ص ٦', chunk: 1 });
  assert.equal(fromSearch.kind, 'page');
  assert.equal(fromSearch.label, 'ج ١ / ص ٦');
  const single = Q.position({ page: 'ص ١٧', chunk: 1 });
  assert.equal(single.kind, 'page');
  assert.equal(single.label, 'ص ١٧');
  assert.equal(Q.position({ page: '', chunk: 1 }).kind, 'text');
});

test('القول الناقص مسودة، ولا يُنسب لعالِم', () => {
  const full = Q.quote({ text: 'إنما الأعمال بالنيات', speaker: 'البخاري', book: 'صحيح البخاري', page: '1:6' });
  assert.equal(full.draft, false);
  assert.deepEqual(full.missing, []);
  assert.equal(Q.attribution(full), 'قال البخاري في «صحيح البخاري»');
  assert.equal(Q.summary(full), 'قال البخاري في «صحيح البخاري» — ج ١ / ص ٦');

  const noSpeaker = Q.quote({ text: 'نص', book: 'كتاب', page: '1:6' });
  assert.equal(noSpeaker.draft, true);
  assert.deepEqual(noSpeaker.missing, ['speaker']);
  assert.equal(Q.attribution(noSpeaker), '');

  const noBook = Q.quote({ text: 'نص', speaker: 'البخاري', page: '1:6' });
  assert.deepEqual(noBook.missing, ['book']);
  assert.equal(Q.attribution(noBook), 'قال البخاري');

  const noPosition = Q.quote({ text: 'نص', speaker: 'البخاري', book: 'صحيح البخاري' });
  assert.deepEqual(noPosition.missing, ['position']);

  const noText = Q.quote({ speaker: 'البخاري', book: 'صحيح البخاري', page: '1:6' });
  assert.equal(noText.draft, true);
  assert.equal(Q.missingLabel(noText.missing), 'النص الحرفي');
});

test('موضع بلا صفحة يُقبل موضعًا، ولا يتحول إلى رقم صفحة مزعوم', () => {
  const item = Q.quote({ text: 'نص', speaker: 'البخاري', book: 'صحيح البخاري', page: '0:0', chunk: 2, segment: 5 });
  assert.equal(item.draft, false);
  assert.equal(item.position.kind, 'text');
  assert.equal(item.position.label, 'موضع في النص');
  assert.match(item.position.detail, /الجزء ٢/);
});

test('قائمة الأقوال: شكل واحد، والنص الفارغ يسقط', () => {
  const list = Q.normalizeList([
    { text: 'أ', speaker: 'س', book: 'ك', page: '1:2', extra: 'يُحذف' },
    { text: '   ', speaker: 'س', book: 'ك' },
    { text: 'ب', speaker: 'س', book: 'ك', chunk: 1 }
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].text, 'أ');
  assert.equal(list[0].extra, undefined);
  assert.equal(list[1].position.kind, 'text');
});

test('من نتيجة بحث داخل الكتاب: القائل مؤلفه والكتاب عنوانه', () => {
  const item = Q.fromSearchHit({ text: 'حديث', page: '1:6', chunk: 1, offset: 20, url: '/v3/text-reader.html?book=x&c=1' },
    { speaker: 'الإمام البخاري', book: 'صحيح البخاري' });
  assert.equal(item.speaker, 'الإمام البخاري');
  assert.equal(item.book, 'صحيح البخاري');
  assert.equal(item.position.label, 'ج ١ / ص ٦');
  assert.equal(item.url, '/v3/text-reader.html?book=x&c=1');
  assert.equal(item.draft, false);
});

test('الرسم يحتاج متصفحًا، فلا ينكسر في node', () => {
  assert.equal(Q.render({ text: 'نص', speaker: 'س', book: 'ك', page: '1:2' }), null);
});
