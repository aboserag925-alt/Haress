'use strict';
// لوحة المشرف: تطبيق Node/Vite مستقل، يُبنى إلى app/dashboard ويخدمه نفس العامل.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('./page-source');

const read = (p) => readPage(path.join(__dirname, p));
const src = (p) => fs.readFileSync(path.join(__dirname, '..', 'dashboard', p), 'utf8');
const main = src('src/main.js');
const api = src('src/api.js');
const built = read('dashboard/index.html');
const admin = read('admin.html');
const viteConfig = read('../dashboard/vite.config.mjs');

test('the dashboard is built by Vite from its own source tree', () => {
  assert.match(viteConfig, /outDir:.*app\/dashboard/);
  assert.match(viteConfig, /base: '\/dashboard\/'/);
  assert.match(built, /\/dashboard\/assets\/index-[A-Za-z0-9_-]+\.js/);
  assert.match(built, /\/dashboard\/assets\/index-[A-Za-z0-9_-]+\.css/);
  assert.match(built, /noindex/);
});

test('it carries every block he asked for', () => {
  for (const label of ['زيارات اليوم', 'أمس', 'آخر ٧ أيام', 'الإجمالي', 'إجمالي الحسابات', 'حسابات اليوم', 'حسابات آخر ٧ أيام']) {
    assert.ok(main.includes(label), label);
  }
  assert.match(main, /أكثر الصفحات فتحًا/);
  assert.match(main, /أكثر عناصر المكتبة فتحًا/);
  assert.match(main, /أحدث الحسابات/);
  assert.match(main, /المشرفون/);
  assert.match(main, /سجل الإجراءات/);
});

test('it reads the admin endpoints behind the same gate', () => {
  assert.match(api, /\/api\/admin\/session/);
  assert.match(api, /\/api\/admin\/stats/);
  assert.match(api, /\/api\/admin\/supervisors/);
  assert.match(api, /\/api\/admin\/audit/);
  assert.match(main, /endpoints\.session\(\)/);
  assert.match(main, /denied\.hidden = false/);
});

test('it refreshes every ten seconds and pauses while the tab is hidden', () => {
  assert.match(main, /setInterval\(\(\) => \{ if \(!document\.hidden\) refresh\(\); \}, 10000\)/);
  assert.match(main, /addEventListener\('visibilitychange'/);
  assert.match(main, /window\.addEventListener\('pagehide', stop\)/);
});

test('it is interactive: range filters, live numbers and charts', () => {
  assert.match(main, /RANGES/);
  assert.match(main, /'اليوم'/);
  assert.match(main, /'الأسبوع'/);
  assert.match(main, /'الشهر'/);
  assert.match(main, /barChart/);
  assert.match(main, /aria-pressed/);
  assert.match(src('src/components/dom.js'), /requestAnimationFrame/);
});

test('the admin page links to it', () => {
  assert.match(admin, /href="\/dashboard"/);
});
