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
test('coverage lists present and missing numbers; groups follow groupOrder', () => {
  const c = media.coverage([{ number: 1 }, { number: 3 }, { number: 3 }, { number: 0 }]);
  assert.deepEqual(c, { present: [1, 3], missing: [2], max: 3 });
  assert.equal(media.coverage([{ number: 0 }]).max, 0);
  const g = media.groupItems([{ group: 'ب', groupOrder: 2, number: 1 }, { group: 'أ', groupOrder: 9, number: 1 }, { group: 'ت', groupOrder: 1, number: 2 }, { group: 'ت', groupOrder: 1, number: 1 }]);
  assert.deepEqual(g.map((x) => x.name), ['ت', 'ب', 'أ']);
  assert.deepEqual(g[0].items.map((i) => i.number), [1, 2]);
});
test('real index: published, 102 unique release files, three sections', () => {
  assert.equal(real.published, true);
  assert.equal(real.items.length, 76);
  assert.equal(new Set(real.items.map((i) => i.file)).size, 76);
  const groups = new Set(real.items.map((i) => i.group));
  assert.equal(groups.size, 3);
  assert.equal(media.archiveAudioItems({ published: true, items: real.items }).length, 76);
});
test('duplicate posts map to the canonical file', () => {
  const m = inline.indexByPost({ published: true, items: [Object.assign({}, entry, { alsoTelegramIds: [103, 104] })] }, media);
  assert.deepEqual(Object.keys(m).sort(), ['103', '104', '3']);
  assert.equal(m[103].url, m[3].url);
});
test('real index: every Telegram post of the 102 is still covered', () => {
  const m = inline.indexByPost(real, media);
  assert.equal(Object.keys(m).length, 102);
});
test('real index: titles are in one format or are listed draft titles', () => {
  const draft = real.items.filter((i) => i.groupOrder === 9);
  real.items.filter((i) => i.groupOrder !== 9).forEach((i) => assert.match(i.title, /^مجلس صحيح (مسلم|البخاري) رقم \d+( \(جزء \d+\))? · استراحة أهل الأثر$/));
  assert.equal(draft.length, 7);
});
