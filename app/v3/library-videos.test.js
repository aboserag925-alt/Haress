'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = __dirname;
const videos = JSON.parse(fs.readFileSync(path.join(dir, 'library-videos.json'), 'utf8'));
const index = JSON.parse(fs.readFileSync(path.join(dir, 'archive-audio.json'), 'utf8'));
const runtime = fs.readFileSync(path.join(dir, 'v3-runtime.js'), 'utf8');

test('every clip maps to a library item with the same session number', () => {
  const byNumber = {};
  index.items.forEach((i) => {
    const group = String(i.group || '');
    const section = /بخاري/.test(group) ? 'bukhari' : /مسلم/.test(group) ? 'muslim' : '';
    if (section && i.number) byNumber[section + ':' + i.number] = i;
  });
  let checked = 0;
  Object.keys(videos.sections).forEach((section) => {
    Object.keys(videos.sections[section]).forEach((number) => {
      const clip = videos.sections[section][number];
      assert.match(clip.id, /^[A-Za-z0-9_-]{11}$/, 'clip id ' + clip.id);
      assert.ok(byNumber[section + ':' + number], 'no library item for ' + section + ' ' + number);
      checked += 1;
    });
  });
  assert.ok(checked >= 25, 'expected at least 25 matched clips, got ' + checked);
});

test('the row renderer offers a video control only when a clip exists, and loads the map once', () => {
  assert.match(runtime, /function videoFor\(item\)/);
  assert.match(runtime, /library-videos\.json/);
  assert.match(runtime, /item\.kind === 'audio' \? videoFor\(item\)/);
  assert.match(runtime, /if \(clip\) \{\s*var watch = window\.HaressYouTubePlayer\.thumbnail\(clip.id/);
});
