'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = __dirname;
const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
const bio = require('./scholar-bio.js');
const data = JSON.parse(read('scholar-bio.json'));

test('صفحة الترجمة عربية RTL وتستعمل نمط الموقع وسكربتًا محليًا فقط', () => {
  const html = read('scholar.html');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /<link rel="stylesheet" href="\/v3\/site\.css\?v=[\w-]+">/);
  assert.match(html, /<script defer src="\/v3\/scholar-bio\.js\?v=[\w-]+"><\/script>/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:/i);
  assert.doesNotMatch(html, /<img|google-site-verification/i);
  for (const id of ['bioName', 'bioTitle', 'bioHeadline', 'bioStatus', 'bioEmpty', 'bioToc', 'bioBlocks']) {
    assert.ok(html.includes('id="' + id + '"'), 'حاوية ناقصة: ' + id);
  }
});

test('ملف البيانات هو المصدر الوحيد: أقسامه بترتيب طلب الشيخ وكلها فارغة', () => {
  assert.deepEqual(data.blocks.map((block) => block.id), bio.BLOCK_ORDER);
  assert.equal(data.identity.name, '');
  assert.equal(data.identity.displayName, 'الدكتور خالد نجم الدين');
  assert.equal(data.updatedAt, '');
  data.blocks.forEach((block) => {
    assert.ok(block.title.trim().length > 0, 'قسم بلا عنوان: ' + block.id);
    assert.ok(typeof block.hint === 'string' && block.hint.length > 0, 'قسم بلا ملاحظة للمحرر: ' + block.id);
    assert.deepEqual(block.paragraphs, [], 'نص غير مزوّد في ' + block.id);
    assert.deepEqual(block.items, [], 'عناصر غير مزوّدة في ' + block.id);
    (block.facts || []).forEach((fact) => {
      assert.equal(fact.value, '', 'قيمة غير مزوّدة في ' + block.id + ': ' + fact.label);
    });
  });
});

test('كل قسم فارغ يُخفى، والاسم يرجع إلى الصيغة المستعملة في الموقع', () => {
  const model = bio.normalize(data);
  assert.equal(model.blocks.length, 0);
  assert.equal(model.hasContent, false);
  assert.equal(model.identity.name, 'الدكتور خالد نجم الدين');
  assert.equal(model.identity.title, '');
  assert.equal(model.identity.headline, '');
});

test('الأقسام المعبأة تُعرض بترتيب طلب الشيخ، والفارغ والحقل بلا قيمة يُسقطان', () => {
  const sample = {
    updatedAt: '  ٢ ديسمبر ٢٠٢٦  ',
    identity: { name: '  ', displayName: 'الدكتور خالد نجم الدين', title: ' أستاذ الحديث ', headline: '' },
    blocks: [
      { id: 'works', title: 'المصنفات', paragraphs: [], items: ['كتاب', '   ', ''], facts: [] },
      { id: 'birth', title: 'الميلاد والعمر', facts: [{ label: 'مكان الميلاد', value: ' القاهرة ' }, { label: 'العمر', value: '   ' }], paragraphs: ['   '], items: [] },
      { id: 'teachers', title: 'مشايخه', paragraphs: [], items: [], facts: [] },
      { id: 'unknown', title: 'قسم غير معروف', items: ['نص'] }
    ]
  };
  const model = bio.normalize(sample);
  assert.deepEqual(model.blocks.map((block) => block.id), ['birth', 'works', 'unknown']);
  assert.equal(model.blocks[0].facts.length, 1);
  assert.equal(model.blocks[0].facts[0].value, 'القاهرة');
  assert.deepEqual(model.blocks[1].items, ['كتاب']);
  assert.equal(model.identity.name, 'الدكتور خالد نجم الدين');
  assert.equal(model.identity.title, 'أستاذ الحديث');
  assert.equal(model.identity.headline, '');
  assert.equal(model.updatedAt, '٢ ديسمبر ٢٠٢٦');
});

test('العرض يبني العقد بالنص ولا يحقن HTML، ويقرأ ملفه المحلي فقط', () => {
  const src = read('scholar-bio.js');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.match(src, /textContent/);
  assert.equal(bio.DATA_URL, './scholar-bio.json');
  const fetches = src.match(/fetch\(/g) || [];
  assert.equal(fetches.length, 0, 'الطلب يمر عبر window.fetch المُمرَّر فقط');
  assert.match(src, /credentials: 'omit'/);
  assert.doesNotMatch(src, /localStorage|sessionStorage|document\.cookie/);
});

test('الصفحة الرئيسية تربط الترجمة من أعلى الصفحة ومن قسم عن المجلس، وصفحة عن المنصة تربطها', () => {
  const index = read('index.html');
  assert.match(index, /<a class="discovery-card" href="\/v3\/scholar\.html">/);
  assert.match(index, /<section id="about"[\s\S]*href="\/v3\/scholar\.html"/);
  assert.match(read('about.html'), /href="\/v3\/scholar\.html"/);
});
