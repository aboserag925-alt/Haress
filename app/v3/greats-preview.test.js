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
test('no network calls, storage, lock or payment code', () => {
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|supabase|paymob|subscri/i);
});
test('every card shows the episode\'s own YouTube cover image', () => {
  /* الصورة من يوتيوب نفسه: لا واجهة برمجية ولا مفتاح، وصورة الغلاف hqdefault موجودة لكل فيديو. */
  assert.match(src, /https:\/\/i\.ytimg\.com\/vi\//);
  assert.match(src, /\/hqdefault\.jpg/);
  assert.match(src, /greats-thumb/);
  assert.match(src, /greats-play/);
  assert.match(src, /classList\.add\('is-fallback'\)/);
});
test('every episode plays inside the site, in the shared video modal, not by leaving for YouTube', () => {
  assert.match(src, /greats-btn/);
  assert.match(src, /window\.HaressVideoModal/);
  assert.match(src, /youtubeId: item\.id/);
  assert.doesNotMatch(src, /iframe|yt-card|yt-stage/);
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
  const makeNode = () => {
    const node = {
      className: '', href: '', type: '', textContent: '', innerHTML: '', src: '', alt: '',
      width: 0, height: 0, loading: '', decoding: '', children: [],
      classList: {
        add(cls) { node.className = (node.className + ' ' + cls).trim(); },
        remove(cls) { node.className = node.className.split(' ').filter((c) => c && c !== cls).join(' '); }
      },
      setAttribute() {}, addEventListener() {},
      appendChild(child) { node.children.push(child); return child; },
      removeChild(child) { const i = node.children.indexOf(child); if (i >= 0) node.children.splice(i, 1); return child; }
    };
    return node;
  };
  const document = {
    readyState: 'complete',
    getElementById: (id) => nodes[id] || null,
    createElement: makeNode,
    addEventListener() {}
  };
  const sandbox = { document, location: { search: '' }, console };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  assert.equal(nodes.greatsItems.children.length, 11, 'every episode is listed');
  assert.equal(nodes.greatsCount.textContent, '١١', 'the counter shows Arabic digits');
  const first = nodes.greatsItems.children[0];
  const thumb = first.children[0];
  const img = thumb.children[0];
  assert.equal(thumb.className, 'greats-thumb', 'the card carries a cover image holder');
  assert.match(img.src, /^https:\/\/i\.ytimg\.com\/vi\/lCNSMeE23Eo\/hqdefault\.jpg$/, 'the cover is that episode\'s own image');
  assert.equal(thumb.children[1].className, 'greats-play', 'the cover carries a play badge');
  assert.equal(nodes.greatsItems.children[3].children[0].className, 'greats-thumb is-tight', 'a portrait-only cover is zoomed in instead of leaving flat margins');
  assert.equal(first.children[1].textContent, 'الشيخ أحمد ديدات رحمه الله تعالى', 'the card shows the episode name without the series prefix');
});
