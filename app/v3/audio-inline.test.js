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
  assert.equal(m[3].url, '/audio/majlis-003.mp3');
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
test('real index: published, 190 unique release files plus a video row, five sections', () => {
  assert.equal(real.published, true);
  assert.equal(real.items.filter((i) => i.file).length, 190);
  assert.equal(new Set(real.items.map((i) => i.file).filter(Boolean)).size, 190);
  const groups = new Set(real.items.map((i) => i.group));
  assert.equal(groups.size, 5);
  assert.equal(media.archiveAudioItems({ published: true, items: real.items }).length, 191);
});

test('real index: the Minshawi archive is its own section with play and Telegram source', () => {
  const groups = media.groupItems(media.archiveAudioItems(real));
  // The draft bucket stays in the data file but is hidden from the public page.
  assert.deepEqual(groups.map((g) => g.id), ['bukhari', 'muslim', 'minshawi', 'manarat']);
  assert.deepEqual(groups.map((g) => g.name), ['صحيح البخاري', 'صحيح مسلم', 'أرشيف الشيخ المنشاوي', 'منارات المحدثين في علم مصطلح الحديث']);
  const minshawi = groups[2];
  assert.equal(minshawi.items.length, 1);
  assert.equal(minshawi.items[0].sourceUrl, 'https://t.me/horaseosona/6');
  assert.equal(minshawi.items[0].url, '/audio/majlis-006.mp3');
  assert.equal(minshawi.items[0].sheikh, 'الشيخ محمد صديق المنشاوي');
  assert.equal(minshawi.items[0].number, 0);
  const byPost = inline.indexByPost(real, media);
  assert.equal(byPost[6].url, minshawi.items[0].url);
});
test('duplicate posts map to the canonical file', () => {
  const m = inline.indexByPost({ published: true, items: [Object.assign({}, entry, { alsoTelegramIds: [103, 104] })] }, media);
  assert.deepEqual(Object.keys(m).sort(), ['103', '104', '3']);
  assert.equal(m[103].url, m[3].url);
});
test('real index: every listed Telegram post is covered, and the two removed lectures are not', () => {
  const m = inline.indexByPost(real, media);
  assert.equal(Object.keys(m).length, 214);
  assert.equal(m[9], undefined);
  assert.equal(m[10], undefined);
});
test('real index: titles are in one format, or are the Minshawi archive, or listed draft titles', () => {
  const draft = real.items.filter((i) => i.groupOrder === 9);
  real.items.filter((i) => i.groupOrder === 1 || i.groupOrder === 2).forEach((i) => assert.match(i.title, /^مجلس صحيح (مسلم|البخاري) رقم \d+( \(جزء \d+\))? · استراحة أهل الأثر$/));
  assert.equal(real.items.filter((i) => i.groupOrder === 3).length, 1);
  assert.equal(draft.length, 3);
});

test('collections are data: order, titles and a video entry all come from the file', () => {
  const data = {
    published: true,
    collections: [
      { id: 'b', title: 'الثاني', order: 20 },
      { id: 'a', title: 'الأول', order: 10 },
      { id: 'v', title: 'مرئيات', order: 30, kind: 'video' }
    ],
    items: [
      { release: true, file: 'majlis-105.mp3', title: 'ب 2', collection: 'b', number: 2 },
      { release: true, file: 'majlis-106.mp3', title: 'أ 1', collection: 'a', number: 1 },
      { release: true, file: 'majlis-107.mp3', title: 'أ 1 جزء 2', collection: 'a', number: 1, part: 2 },
      { kind: 'video', youtubeId: 'dQw4w9WgXcQ', title: 'مقطع مرئي', collection: 'v', number: 1 },
      { kind: 'video', youtubeId: 'bad id', title: 'مرفوض', collection: 'v', number: 2 }
    ]
  };
  const items = media.archiveAudioItems(data);
  assert.equal(items.length, 4);
  const groups = media.groupItems(items);
  assert.deepEqual(groups.map((g) => g.name), ['الأول', 'الثاني', 'مرئيات']);
  assert.deepEqual(groups[0].items.map((i) => i.part), [0, 2]);
  assert.equal(groups[2].items[0].kind, 'video');
  assert.equal(groups[2].items[0].youtubeId, 'dQw4w9WgXcQ');
  assert.equal(groups[2].items[0].url, '');
});
test('video opens in a modal with close and share; audio keeps the in-row player', () => {
  assert.match(runtime, /function openVideoRow[\s\S]*v3VideoModal[\s\S]*youtube-nocookie\.com\/embed\/[\s\S]*autoplay=1/);
  assert.match(runtime, /v3-video-close/);
  assert.match(runtime, /v3-video-share/);
  assert.match(runtime, /e\.key === 'Escape'\) closeVideoModal/);
  assert.match(runtime, /function openAudioRow/);
});
