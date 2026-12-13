const { readPage } = require('../page-source.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = readPage(path.join(__dirname, 'index.html'));
const src = fs.readFileSync(path.join(__dirname, 'greats-preview.js'), 'utf8');
const card = fs.readFileSync(path.join(__dirname, 'video-card.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const G = require('./greats-preview.js');
test('11 verified episodes with valid unique YouTube ids', () => {
  assert.equal(G.EPISODES.length, 11);
  const ids = G.EPISODES.map((e) => e.id);
  assert.equal(new Set(ids).size, 11);
  ids.forEach((id) => assert.match(id, /^[A-Za-z0-9_-]{11}$/));
  G.EPISODES.forEach((e) => assert.match(e.title, /^عظماء الإسلام/));
});
test('every episode carries its real YouTube length and a card name that is the person alone', () => {
  /* المدة بالثواني كما هي على صفحة الفيديو نفسها، والاسم على البطاقة اسم الشخصية بلا شرح ولا «رحمه الله». */
  G.EPISODES.forEach((e) => {
    assert.equal(typeof e.duration, 'number', 'the length is stored in seconds');
    assert.ok(Number.isInteger(e.duration) && e.duration > 600 && e.duration < 4 * 3600, 'a real video length, not a guess');
    assert.ok(e.name && e.name.length <= 22, 'the card name is short enough for one line');
    assert.doesNotMatch(e.name, /رحمه الله|مؤسس|الشهيد|المحارب|عظماء الإسلام/, 'no honorific, description or series prefix on the card');
    assert.ok(e.title.indexOf(e.name) >= 0 || e.title.length > e.name.length, 'the full title is kept for aria-label and the video modal');
  });
  assert.equal(G.durationText(2954), '49:14');
  assert.equal(G.durationText(6557), '1:49:17');
  assert.equal(G.durationText(0), '');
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
  /* الصورة من يوتيوب نفسه: لا واجهة برمجية ولا مفتاح، وصورة الغلاف hqdefault موجودة لكل فيديو.
     الرسم نفسه في المكوّن المشترك video-card.js، فيبقى الشكل واحدًا في كل أقسام الموقع. */
  assert.match(card, /https:\/\/i\.ytimg\.com\/vi\//);
  assert.match(card, /\/hqdefault\.jpg/);
  assert.match(card, /video-card-thumb/);
  assert.match(card, /video-card-play/);
  assert.match(card, /classList\.add\('is-fallback'\)/);
  assert.match(src, /require\('\.\/video-card\.js'\)|window\.HaressVideoCard/, 'the section draws with the shared card');
  assert.match(src, /VC\.create\(/, 'and does not rebuild the card itself');
});
test('every episode plays inside the site, in the shared video modal, not by leaving for YouTube', () => {
  assert.match(src, /window\.HaressVideoModal/);
  assert.match(src, /youtubeId: item\.id/);
  assert.doesNotMatch(src, /iframe|yt-card|yt-stage/);
  assert.doesNotMatch(src, /a\.href = 'https:\/\/www\.youtube\.com\/watch/);
  assert.match(html, /id="greatsItems" class="video-grid(?: [^"]*)?"/);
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
  const makeNode = (tag) => {
    const node = {
      tag, className: '', href: '', type: '', textContent: '', innerHTML: '', src: '', alt: '', title: '',
      width: 0, height: 0, loading: '', decoding: '', children: [],
      classList: {
        add(cls) { node.className = (node.className + ' ' + cls).trim(); },
        remove(cls) { node.className = node.className.split(' ').filter((c) => c && c !== cls).join(' '); }
      },
      attrs: {},
      setAttribute(k, v) { node.attrs[k] = v; }, addEventListener() {},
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
  /* المكوّن المشترك يُحمَّل قبل القسم، كما في الصفحة نفسها. */
  vm.runInNewContext(card, sandbox);
  vm.runInNewContext(src, sandbox);
  assert.equal(nodes.greatsItems.children.length, 11, 'every episode is listed');
  assert.equal(nodes.greatsCount.textContent, '١١', 'the counter shows Arabic digits');
  const first = nodes.greatsItems.children[0];
  const thumb = first.children[0];
  const img = thumb.children[0];
  assert.equal(first.className, 'video-card', 'the shared card draws every episode');
  assert.equal(thumb.className, 'video-card-thumb', 'the card carries a cover image holder');
  assert.match(img.src, /^https:\/\/i\.ytimg\.com\/vi\/lCNSMeE23Eo\/hqdefault\.jpg$/, 'the cover is that episode\'s own image');
  assert.equal(thumb.children[1].className, 'video-card-play', 'the cover carries a play badge');
  assert.equal(nodes.greatsItems.children[3].children[0].className, 'video-card-thumb is-tight', 'a portrait-only cover is zoomed in instead of leaving flat margins');
  assert.equal(first.children[1].textContent, 'الشيخ أحمد ديدات', 'the card shows the person\'s name only');
  assert.equal(thumb.children[2].className, 'video-card-duration', 'the cover carries the real length badge');
  assert.equal(thumb.children[2].textContent, '49:14', 'the badge shows the real YouTube length');
  assert.match(first.attrs['aria-label'], /الشيخ أحمد ديدات رحمه الله تعالى/, 'the full title stays in the accessible label');
});
