const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(__dirname, 'greats-preview.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const G = require('./greats-preview.js');
test('11 verified episodes with valid unique YouTube ids', () => {
  assert.equal(G.EPISODES.length, 11);
  const ids = G.EPISODES.map((e) => e.id);
  assert.equal(new Set(ids).size, 11);
  ids.forEach((id) => assert.match(id, /^[A-Za-z0-9_-]{11}$/));
  G.EPISODES.forEach((e) => assert.match(e.title, /^عظماء الإسلام/));
});
test('section and nav entry are hidden by default and wired', () => {
  assert.match(html, /<section id="greats" hidden/);
  assert.match(html, /id="t11"[^>]*hidden/);
  assert.match(runtime, /'greats','tgaudio'\]/);
  assert.match(html, /greats-preview\.js\?v=/);
});
test('no network, storage, lock or payment code', () => {
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|supabase|paymob|subscri/i);
});
test('episodes use the same thumbnail-first player as the library', () => {
  assert.match(src, /player\.thumbnail\(item.id, item.title\)/);
  assert.match(src, /player\.sourceLink\(item.id\)/);
  assert.doesNotMatch(src, /createElement\('iframe'\)/);
  assert.match(html, /id="greatsItems" class="greats-list yt-grid"/);
});
