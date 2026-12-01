const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(__dirname, 'audio-preview.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const A = require('./audio-preview.js');
test('not published by default, section and nav hidden and wired', () => {
  assert.equal(A.isPublished(), false);
  assert.match(html, /<section id="tgaudio" hidden/);
  assert.match(html, /id="t12"[^>]*hidden/);
  assert.match(html, /<details id="tgaudioBox"/);
  assert.match(runtime, /'tgaudio'\]/);
  assert.match(html, /audio-preview\.js\?v=/);
});
test('only audio items with a t.me post link are listed', () => {
  const ok = { type: 'audio', title: 'مجلس 1', url: 'https://t.me/horaseosona/12' };
  const out = A.safeItems({ items: [ok, { type: 'book', title: 'x', url: 'https://t.me/a/1' }, { type: 'audio', title: 'y', url: 'https://evil.test/1' }, { type: 'audio', title: '', url: 'https://t.me/a/2' }] });
  assert.deepEqual(out, [{ title: ok.title, by: '', url: ok.url, duration: '' }]);
  assert.equal(A.safeItems({ items: [Object.assign({}, ok, { duration: '1:22:38' }), Object.assign({}, ok, { duration: '<b>x' })] }).map((i) => i.duration).join('|'), '1:22:38|');
  assert.deepEqual(A.safeItems(null), []);
});
test('links only: no audio element, no storage, no payment code', () => {
  assert.doesNotMatch(src, /<audio|new Audio|localStorage|sessionStorage|supabase|paymob/i);
  assert.match(src, /noopener noreferrer/);
});
