'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, 'library-youtube.js'), 'utf8');
const { readPage: readRaw } = require('../page-source.js');
const read = (p) => readRaw(path.join(__dirname, '..', p));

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

test('the shelf draws every video with the shared video card, not its own markup', () => {
  assert.match(src, /window\.HaressVideoCard/, 'the shared component from video-card.js');
  assert.match(src, /VC\.create\(\{/, 'one card component for the whole site');
  assert.match(src, /href: '\/v3\/lesson\/youtube-' \+ item\.id/, 'the title still links to the lesson page on the site');
  assert.match(src, /durationSeconds: item\.durationSeconds/, 'the real length comes from the archive response');
  assert.match(src, /window\.HaressVideoModal/, 'the card plays in the site video modal');
  assert.match(src, /function shortLabel\(item\)/, 'the card title is short: series name and episode number');
  assert.match(src, /series\.short/, 'short names come from the archive response');
  assert.match(src, /state\.seriesById/, 'the series map is built from the response, not typed in');
});

test('a video with no series still gets a short label, and the card never breaks the grid', () => {
  assert.match(src, /return text\.trim\(\) \|\| title/, 'the long title is trimmed of the speaker credit');
  assert.match(src, /indexOf\(series\.name\) === 0/, 'a known series name is not repeated on the card');
  assert.match(src, /if \(el\) grid\.appendChild\(el\)/, 'a card that cannot be drawn is skipped, not left empty');
  assert.match(read('v3/index.html'), /id="ytItems" class="video-grid"/);
});

test('series episodes keep one line, every other video title gets two', () => {
  assert.match(src, /lines: shortKnown \? 1 : 2/, 'the card knows which title is long');
  assert.match(src, /var shortKnown = Boolean\(series && series\.short && item\.episode\)/, 'a known series and episode means a short label');
});
