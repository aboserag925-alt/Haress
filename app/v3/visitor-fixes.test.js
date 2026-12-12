'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('../page-source');
const app = path.join(__dirname, '..');
const read = (p) => readPage(path.join(app, p));

test('qibla bearing is only the number; the page markup already says "من الشمال"', () => {
  const runtime = read('v3/v3-runtime.js');
  assert.match(runtime, /textContent = Math\.round\(bearing\)\+'°';/);
  assert.doesNotMatch(runtime, /Math\.round\(bearing\)\+'° من الشمال'/);
  assert.match(read('v3/index.html'), /<b id="qiblaBearing">—°<\/b><span>من الشمال<\/span>/);
});

test('/favicon.ico exists and is a real ICO file', () => {
  const ico = fs.readFileSync(path.join(app, 'favicon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 1);
});

test('the Arabic display webfont (Amiri) is preloaded', () => {
  const html = read('v3/index.html');
  assert.match(html, /<link rel="preload" href="\/v3\/fonts\/amiri-arabic-700\.woff2" as="font" type="font\/woff2" crossorigin>/);
});

test('changed scripts and styles get new cache-busting versions and the service worker follows', () => {
  const html = read('v3/index.html');
  const sw = read('v3/sw.js');
  for (const ref of ['/v3/site.css?v=20261212-docs5', '/v3/v3-runtime.js?v=20261212-autoloc1', '/v3/nudge-v4.css?v=20261210-contrast1', '/v3/v3.js?v=20261212-ms1', '/v3/lecture-recordings.js?v=20261207-rec1']) {
    assert.ok(html.includes(ref), ref + ' in index.html');
    assert.ok(sw.includes(ref), ref + ' in sw.js');
  }
  assert.ok(html.includes('/v3/push.js?v=os6'));
});

test('notification prompt can be closed (x, later, Escape) and reserves space only while open', () => {
  const push = read('v3/push.js');
  assert.match(push, /x\.setAttribute\('aria-label', 'إغلاق'\)/);
  assert.match(push, /e\.key === 'Escape'/);
  assert.match(push, /style\.paddingBottom = basePad/);
  assert.match(push, /removeEventListener\('keydown', onKey\)/);
});

test('book reader sizes the file from Content-Range and never depends on a fixed 8 s timeout', () => {
  const reader = read('books-reader.js');
  assert.match(reader, /content-range/);
  assert.match(reader, /PDFDataRangeTransport\(head\.total/);
  assert.doesNotMatch(reader, /withTimeout\(task,8000\)/);
});

test('auth-client.js is not loaded by the page; the runtime loads it on demand', () => {
  const html = read('v3/index.html');
  const runtime = read('v3/v3-runtime.js');
  const sw = read('v3/sw.js');
  assert.equal(html.includes('auth-client.js'), false);
  assert.match(runtime, /function loadAuthClient\(\)/);
  assert.match(runtime, /data-v3-target="account"/);
  assert.match(runtime, /PASSWORD_RECOVERY/);
  assert.equal(/EXTERNAL = \[[^\]]*auth-client/.test(sw), false, 'not precached');
  assert.ok(sw.includes("EXTERNAL_LAZY = ['/auth-client.js']"));
});
