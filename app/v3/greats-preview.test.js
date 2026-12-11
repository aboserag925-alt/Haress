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
test('episodes are plain buttons that open the video, not thumbnail cards', () => {
  assert.match(src, /greats-btn/);
  assert.doesNotMatch(src, /iframe|ytimg|yt-card|yt-stage/);
  assert.match(html, /id="greatsItems" class="greats-list(?: [^"]*)?"/);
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
    createElement: () => ({ className: '', href: '', textContent: '', setAttribute() {} }),
    addEventListener() {}
  };
  const sandbox = { document, location: { search: '' }, console };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  assert.equal(nodes.greatsItems.children.length, 11, 'every episode is listed');
  assert.equal(nodes.greatsCount.textContent, '١١', 'the counter shows Arabic digits');
});
