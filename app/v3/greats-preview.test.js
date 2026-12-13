const { readPage } = require('../page-source.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = readPage(path.join(__dirname, 'index.html'));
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
test('every episode plays inside the site, in the shared video modal, not by leaving for YouTube', () => {
  assert.match(src, /greats-btn/);
  assert.match(src, /window\.HaressVideoModal/);
  assert.match(src, /youtubeId: item\.id/);
  assert.doesNotMatch(src, /iframe|ytimg|yt-card|yt-stage/);
  assert.doesNotMatch(src, /a\.href = 'https:\/\/www\.youtube\.com\/watch/);
  assert.match(html, /id="greatsItems" class="greats-list(?: [^"]*)?"/);
  assert.match(runtime, /window\.HaressVideoModal = \{ open:/);
  assert.match(runtime, /youtube-nocookie\.com\/embed\//);
});

test('the modal offers a YouTube link for anyone whose browser blocks the embed', () => {
  assert.match(runtime, /v3-video-external/);
  assert.match(runtime, /فتح الفيديو على يوتيوب/);
});
test('the episode counter is written in Arabic digits, with no ReferenceError', () => {
  const vm = require('node:vm');
  const nodes = {
    t11: { hidden: true, click() {} },
    greats: { hidden: true },
    greatsItems: { children: [], appendChild(node) { this.children.push(node); } },
    greatsCount: { textContent: '؟' }
  };
  const document = {
    readyState: 'complete',
    getElementById: (id) => nodes[id] || null,
    createElement: () => ({ className: '', href: '', type: '', textContent: '', setAttribute() {}, addEventListener() {} }),
    addEventListener() {}
  };
  const sandbox = { document, location: { search: '' }, console };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  assert.equal(nodes.greatsItems.children.length, 11, 'every episode is listed');
  assert.equal(nodes.greatsCount.textContent, '١١', 'the counter shows Arabic digits');
});
