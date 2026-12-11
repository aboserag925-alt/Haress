'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, 'library-youtube.js'), 'utf8');

test('the YouTube shelf only accepts a real video: id, title and a link carrying that id', () => {
  assert.match(src, /function realVideo\(item\)/);
  assert.match(src, /\^\[A-Za-z0-9_-\]\{11\}\$/, 'the 11-character YouTube id is required');
  assert.match(src, /youtube\\\.com/, 'links must point at youtube.com');
  assert.match(src, /return id === item\.id/, 'the link id must match the video id');
});

test('the shelf stays hidden when nothing real is available', () => {
  assert.match(src, /data\.items\.filter\(realVideo\)/, 'only validated entries are rendered');
  assert.match(src, /if \(!items\.length\) \{ loaded = false; section\.hidden = true; grid\.textContent = ''; return; \}/);
  // section.hidden = false must only run after the guard above
  const guardAt = src.indexOf('if (!items.length)');
  const showAt = src.indexOf('section.hidden = false');
  assert.ok(guardAt > 0 && showAt > guardAt, 'the shelf is shown only after the empty check');
});

test('no placeholder video can be rendered by the shelf code', () => {
  assert.doesNotMatch(src, /dQw4w9WgXcQ/);
  assert.doesNotMatch(src, /فيديو تجريبي/);
  assert.doesNotMatch(src, /placeholder/i);
});

test('the shelf prefers the full archive route and falls back to the latest-videos route', () => {
  assert.match(src, /\/api\/youtube-archive/);
  assert.match(src, /\/api\/youtube-videos/);
  assert.match(src, /state\.series\.filter/, 'series chips come from the archive response');
});

test('debates and refutations are rendered as their own block, apart from the teaching series', () => {
  assert.match(src, /s\.kind !== 'debate'/, 'teaching chips exclude the debate series');
  assert.match(src, /s\.kind === 'debate' && s\.count > 0/);
  assert.match(src, /head\.textContent = 'المناظرات والحوارات'/);
  assert.match(src, /box\.className = 'yt-debates'/);
});
