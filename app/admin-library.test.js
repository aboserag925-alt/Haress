'use strict';
/*
 * لوحة المكتبة: فحص فهرس التخزين قبل أي كتابة، والكتابة بموافقة صريحة بس.
 *
 * الصفحة نفسها هي المصدر: التاب واللوحة في admin.html، والمنطق في admin-app.js، وقاعدة الإخفاء
 * في admin.css. الاختبارات دي بتتأكد إن مفيش طريق يكتب الفهرس من غير فحص وموافقة.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readPage } = require('./page-source');

const page = readPage(path.join(__dirname, 'admin.html'));

test('the library is its own tab, hidden until it is chosen', () => {
  assert.match(page, /data-tab="library">المكتبة</);
  assert.match(page, /id="libraryPanel" data-tabpanel="library" hidden/);
  assert.match(page, /body:not\(\[data-active-tab="library"\]\) \[data-tabpanel="library"\]\{display:none!important\}/);
  assert.match(page, /TABS=\['home','lectures','library'/);
  assert.match(page, /\$\('libraryPanel'\)\.hidden=false/);
});

test('the panel explains what the index is and what publishing means', () => {
  assert.match(page, /id="libraryState"/);
  assert.match(page, /id="libraryReport"/);
  assert.match(page, /الملفات اللي مش في الفهرس تنشر على طول من غير مراجعة/);
  assert.match(page, /حتى لو الملفات نفسها موجودة في التخزين/);
});

test('the first call is a dry run that writes nothing', () => {
  assert.match(page, /function libraryCheck\(\)\{[\s\S]*?libraryQuery\(true\)/);
  assert.match(page, /return libraryApi\+'\?dryRun='\+\(dryRun\?'1':'0'\)\+publish/);
  // الفحص مابيطلبش النشر أصلًا؛ النشر بيتحدد من مربع الاختيار وحده.
  assert.match(page, /\$\('libraryPublish'\)\.checked\?'&status=approved':''/);
});

test('rebuilding stays disabled until a valid plan was seen', () => {
  assert.match(page, /<button id="libraryRebuildBtn" type="button" disabled>/);
  assert.match(page, /if\(libraryBusy\|\|!libraryPlan\)return;/);
  assert.match(page, /libraryPlan=report;rebuild\.disabled=false/);
  assert.match(page, /rebuild\.disabled=true;libraryPlan=null;/);
});

test('a write needs a confirmation that says what becomes public', () => {
  assert.match(page, /if\(!window\.confirm\(question\)\)return;/);
  assert.match(page, /وكل ملف مش في الفهرس هيتنشر للزوار على طول من غير مراجعة/);
  assert.match(page, /مش هيظهروا للزوار لحد ما تنشرهم/);
  assert.match(page, /libraryQuery\(false\)/);
});

test('a library check or rebuild cannot be submitted twice while busy', () => {
  assert.match(page, /let libraryBusy=false;/);
  assert.match(page, /async function libraryCheck\(\)\{[\s\S]*?if\(libraryBusy\)return;[\s\S]*?libraryBusy=true;/);
  assert.match(page, /async function libraryRebuild\(\)\{[\s\S]*?if\(libraryBusy\|\|!libraryPlan\)return;/);
  assert.match(page, /finally\{check\.disabled=false;libraryBusy=false\}/);
});

test('the page never runs the rebuild on load', () => {
  const loadCalls = page.match(/libraryCheck\(\)|libraryRebuild\(\)/g) || [];
  assert.deepEqual(loadCalls.sort(), ['libraryCheck()', 'libraryRebuild()'].sort());
  assert.match(page, /\$\('libraryCheckBtn'\)\.addEventListener\('click',libraryCheck\)/);
  assert.match(page, /\$\('libraryRebuildBtn'\)\.addEventListener\('click',libraryRebuild\)/);
});

test('the report names the numbers an owner needs before writing', () => {
  for (const label of ['عناصر الفهرس قبل الفحص', 'عناصر الفهرس بعد البناء', 'ملفات موجودة في التخزين', 'النسخة الاحتياطية المستخدمة']) {
    assert.ok(page.includes(label), label);
  }
  assert.match(page, /report\.backupSource\|\|'مفيش نسخة احتياطية غير فاضية'/);
});
