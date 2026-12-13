'use strict';
/* بطاقة الفيديو الموحّدة: الشكل واحد في كل قوائم الفيديوهات — صورة 16:9، مدة حقيقية في زاويتها،
   علامة تشغيل، وعنوان قصير على سطر واحد. الاختبار يبني البطاقة في DOM وهمي ويتأكد من أجزائها. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, 'video-card.js');
const src = fs.readFileSync(file, 'utf8');
const VC = require(file);
const css = fs.readFileSync(path.join(__dirname, 'video-card.css'), 'utf8');

function makeNode(tag) {
  const node = {
    tag: tag || 'div', className: '', href: '', type: '', textContent: '', innerHTML: '',
    src: '', alt: '', title: '', width: 0, height: 0, loading: '', decoding: '', children: [], attrs: {},
    classList: {
      add(cls) { node.className = (node.className + ' ' + cls).trim(); },
      remove(cls) { node.className = node.className.split(' ').filter((c) => c && c !== cls).join(' '); },
      contains(cls) { return node.className.split(' ').indexOf(cls) >= 0; }
    },
    setAttribute(k, v) { node.attrs[k] = v; },
    addEventListener() {},
    appendChild(child) { node.children.push(child); return child; },
    removeChild(child) { const i = node.children.indexOf(child); if (i >= 0) node.children.splice(i, 1); return child; }
  };
  return node;
}

function withDocument(fn) {
  const previous = global.document;
  global.document = { createElement: makeNode };
  try { return fn(); } finally { global.document = previous; }
}

test('the length is the video\'s real one, as a player shows it', () => {
  assert.equal(VC.formatDuration(2954), '49:14');
  assert.equal(VC.formatDuration(6557), '1:49:17');
  assert.equal(VC.formatDuration(59), '0:59');
  assert.equal(VC.formatDuration(3600), '1:00:00');
  assert.equal(VC.formatDuration(0), '', 'no length means no badge, never 0:00');
  assert.equal(VC.formatDuration(null), '');
  assert.equal(VC.formatDuration('bad'), '');
});

test('the cover is the video\'s own YouTube image, cropped by CSS to 16:9', () => {
  assert.equal(VC.thumbUrl('lCNSMeE23Eo'), 'https://i.ytimg.com/vi/lCNSMeE23Eo/hqdefault.jpg');
  assert.match(css, /\.video-card-thumb\{[^}]*aspect-ratio:16\/9/, 'the frame is 16:9 so the letterboxed cover is cropped');
  assert.match(css, /\.video-card-thumb img\{[^}]*object-fit:cover/, 'cover, not contain: the black bars are cut off');
  assert.match(css, /\.video-card-title\{[^}]*white-space:nowrap/, 'the title stays on one line');
  assert.match(css, /\.video-card-title\{[^}]*text-overflow:ellipsis/, 'and ends in an ellipsis instead of wrapping');
});

test('a card with a lesson page: stage button plays, title links to the lesson', () => withDocument(() => {
  const card = VC.create({ id: 'lCNSMeE23Eo', title: 'عظماء الإسلام: الشيخ أحمد ديدات', label: 'الشيخ أحمد ديدات', durationSeconds: 2954, href: '/v3/lesson/youtube-lCNSMeE23Eo' });
  assert.equal(card.className, 'video-card');
  assert.equal(card.tag, 'article');
  const stage = card.children[0];
  const link = card.children[1];
  assert.equal(stage.className, 'video-card-stage');
  assert.equal(stage.type, 'button', 'the cover is a button, so it plays in place');
  assert.match(stage.attrs['aria-label'], /الشيخ أحمد ديدات/, 'the accessible name carries the full title');
  assert.match(stage.attrs['aria-label'], /المدة 49:14/);
  assert.equal(link.className, 'video-card-title');
  assert.equal(link.href, '/v3/lesson/youtube-lCNSMeE23Eo', 'the title stays a link to the lesson page');
  assert.equal(link.textContent, 'الشيخ أحمد ديدات', 'one short line on the card');
  assert.equal(link.title, 'عظماء الإسلام: الشيخ أحمد ديدات', 'the full title is still reachable');
}));

test('a card with no lesson page is one button, like «عظماء الإسلام»', () => withDocument(() => {
  const card = VC.create({ id: 'lCNSMeE23Eo', title: 'عظماء الإسلام: الشيخ أحمد ديدات', label: 'الشيخ أحمد ديدات', durationSeconds: 2954 });
  assert.equal(card.className, 'video-card');
  assert.equal(card.tag, 'button');
  assert.equal(card.type, 'button');
  assert.equal(card.children[0].className, 'video-card-thumb');
  assert.equal(card.children[1].className, 'video-card-title');
  assert.match(card.attrs['aria-label'], /عظماء الإسلام: الشيخ أحمد ديدات/);
}));

test('the cover carries the play mark and the real length badge, and survives a blocked image', () => withDocument(() => {
  const card = VC.create({ id: 'lCNSMeE23Eo', title: 'حلقة', label: 'حلقة', durationSeconds: 6557, tight: true, eager: true, fallbackLabel: 'عظماء الإسلام' });
  const thumb = card.children[0];
  assert.equal(thumb.className, 'video-card-thumb is-tight', 'a portrait cover is zoomed in instead of leaving flat margins');
  const img = thumb.children[0];
  assert.equal(img.src, 'https://i.ytimg.com/vi/lCNSMeE23Eo/hqdefault.jpg');
  assert.equal(img.alt, '', 'decorative: the button already names the video');
  assert.equal(img.loading, 'eager');
  assert.equal(thumb.children[1].className, 'video-card-play');
  assert.equal(thumb.children[2].className, 'video-card-duration');
  assert.equal(thumb.children[2].textContent, '1:49:17');
  assert.match(src, /mqdefault\.jpg/, 'a missing hqdefault falls back to the smaller cover first');
  assert.match(src, /classList\.add\('is-fallback'\)/, 'and then to the plain green card, never an empty box');
  assert.equal(thumb.attrs['data-fallback'], 'عظماء الإسلام');
}));

test('no video without a real id can be drawn, and nothing is fetched or stored', () => {
  assert.match(src, /encodeURIComponent\(String\(id \|\| ''\)\)/);
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|localStorage|sessionStorage/);
  assert.doesNotMatch(src, /dQw4w9WgXcQ/);
});

test('a long title from a video with no known series gets two lines, not one cramped line', () => withDocument(() => {
  const one = VC.create({ id: 'lCNSMeE23Eo', title: 'حلقة', label: 'صحيح مسلم 74', durationSeconds: 100 });
  assert.equal(one.children[1].className, 'video-card-title', 'a short label stays on one line');
  const two = VC.create({ id: 'lCNSMeE23Eo', title: 'قيمة الإسناد في أمة محمد التي تفردت به عن سائر الأمم', label: 'قيمة الإسناد في أمة محمد التي تفردت به عن سائر الأمم', lines: 2 });
  assert.equal(two.children[1].className, 'video-card-title is-two-lines', 'a long title takes two lines');
  assert.match(css, /\.video-card-title\.is-two-lines\{[^}]*-webkit-line-clamp:2/, 'clamped at the second line');
  assert.match(css, /\.video-card-title\.is-two-lines\{[^}]*white-space:normal/, 'and allowed to wrap');
}));
