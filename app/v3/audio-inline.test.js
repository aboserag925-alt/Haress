const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const media = require('./library-media.js');
const inline = require('./audio-inline.js');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const yt = fs.readFileSync(path.join(__dirname, 'library-youtube.js'), 'utf8');
const real = JSON.parse(fs.readFileSync(path.join(__dirname, 'archive-audio.json'), 'utf8'));
const entry = { release: true, file: 'majlis-003.mp3', title: 'مجلس 3', telegramId: 3 };
test('unpublished index gives no in-site player', () => {
  assert.equal(real.published, false);
  assert.deepEqual(inline.indexByPost({ published: false, items: [entry] }, media), {});
});
test('published index maps telegram post id to a fixed release URL', () => {
  const m = inline.indexByPost({ published: true, items: [entry, { release: true, file: '../x.mp3', title: 'bad', telegramId: 9 }, { release: true, file: 'majlis-004.mp3', title: 'no id' }] }, media);
  assert.deepEqual(Object.keys(m), ['3']);
  assert.match(m[3].url, /^https:\/\/github\.com\/aboserag925-alt\/haress-audio\/releases\/download\/majalis\/majlis-003\.mp3$/);
  assert.equal(m[3].sourceUrl, 'https://t.me/horaseosona/3');
});
test('library item carries a telegram source link only with a valid id', () => {
  const [a, b] = media.archiveAudioItems({ published: true, items: [entry, { release: true, file: 'majlis-004.mp3', title: 'x', telegramId: '1/../2' }] });
  assert.equal(a.sourceUrl, 'https://t.me/horaseosona/3');
  assert.equal(b.sourceUrl, '');
});
test('wiring: scripts, source links, youtube source link', () => {
  assert.match(html, /audio-inline\.js\?v=/);
  assert.ok(html.indexOf('audio-inline.js') < html.indexOf('audio-preview.js'));
  assert.match(runtime, /library-source-link/);
  assert.match(yt, /yt-source/);
  assert.match(yt, /youtube-nocookie\.com\/embed/);
});
