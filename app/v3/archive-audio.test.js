const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const media = require('./library-media.js');
const { readPage } = require('../page-source.js');
const html = readPage(path.join(__dirname, 'index.html'));
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const yt = fs.readFileSync(path.join(__dirname, 'library-youtube.js'), 'utf8');
const real = JSON.parse(fs.readFileSync(path.join(__dirname, 'archive-audio.json'), 'utf8'));
const entry = { release: true, file: 'majlis-003.mp3', title: 'مجلس 3', telegramId: 3 };
test('no item carries a Telegram source link; playback stays in the site', () => {
  const items = media.archiveAudioItems({ published: true, items: [entry] });
  assert.equal(items[0].url, '/audio/majlis-003.mp3');
  assert.equal(items[0].sourceUrl, undefined);
  assert.doesNotMatch(runtime, /library-source-link|v3-row-src|المصدر على تيليجرام/);
  assert.doesNotMatch(media.__src || '', /t\.me/);
});
test('wiring: the in-site player is loaded, and every video keeps a way back to its YouTube source', () => {
  assert.match(html, /audio-preview\.js\?v=/);
  assert.doesNotMatch(html, /audio-inline\.js/);
  assert.match(yt, /youtube-nocookie\.com\/embed/);
  /* بطاقة الفيديو بقت صورة ومدة وعنوان على سطر واحد (نفس شكل «عظماء الإسلام»)، فرابط المصدر
     انتقل إلى نافذة الفيديو وإلى صفحة الدرس — ولم يُحذف من الموقع. */
  assert.match(runtime, /فتح الفيديو على يوتيوب/);
  const lesson = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'worker', 'lesson-page.js'), 'utf8');
  assert.match(lesson, /المصدر على يوتيوب/);
});
test('coverage lists present and missing numbers; groups follow groupOrder', () => {
  const c = media.coverage([{ number: 1 }, { number: 3 }, { number: 3 }, { number: 0 }]);
  assert.deepEqual(c, { present: [1, 3], missing: [2], max: 3 });
  assert.equal(media.coverage([{ number: 0 }]).max, 0);
  const g = media.groupItems([{ group: 'ب', groupOrder: 2, number: 1 }, { group: 'أ', groupOrder: 9, number: 1 }, { group: 'ت', groupOrder: 1, number: 2 }, { group: 'ت', groupOrder: 1, number: 1 }]);
  assert.deepEqual(g.map((x) => x.name), ['ت', 'ب', 'أ']);
  assert.deepEqual(g[0].items.map((i) => i.number), [1, 2]);
});
test('real index: published, every archived recording plus the video rows, five sections', () => {
  assert.equal(real.published, true);
  const audio = real.items.filter((i) => i.file);
  assert.equal(audio.length, 282);
  // A bare file name can exist both as a release asset and inside an archive.org item; the source
  // prefix is what keeps two different recordings apart.
  assert.equal(new Set(audio.map((i) => (i.release === true ? 'release:' : 'archive:') + i.file)).size, 282);
  const groups = new Set(real.items.map((i) => i.group));
  assert.equal(groups.size, 5);
  // الإجمالي = كل تسجيل صوتي + صفوف الفيديو، فلا يتعطّل الاختبار كلما أُضيف مجلس فيديو جديد
  const videos = real.items.filter((i) => i.kind === 'video');
  assert.equal(videos.length, 2);
  assert.equal(media.archiveAudioItems({ published: true, items: real.items }).length, audio.length + videos.length);
});

test('real index: the Minshawi archive is its own section, played in place', () => {
  const groups = media.groupItems(media.archiveAudioItems(real));
  // No section is hidden any more: the loose recordings have their own public section
  // (user approved publishing them on Dec 10 2026).
  assert.deepEqual(groups.map((g) => g.id), ['bukhari', 'muslim', 'minshawi', 'manarat', 'misc']);
  assert.deepEqual(groups.map((g) => g.name), ['صحيح البخاري', 'صحيح مسلم', 'أرشيف الشيخ المنشاوي', 'منارات المحدثين في علم مصطلح الحديث', 'مجالس ومقاطع متفرقة']);
  const minshawi = groups[2];
  assert.equal(minshawi.items.length, 1);
  assert.equal(minshawi.items[0].url, '/audio/majlis-006.mp3');
  assert.equal(minshawi.items[0].sheikh, 'الشيخ محمد صديق المنشاوي');
  assert.equal(minshawi.items[0].number, 0);
});
test('real index: every release file is a plain audio file the site can serve', () => {
  real.items.filter((i) => i.release === true).forEach((i) => {
    assert.match(i.file, /^[^/\\]+\.(mp3|m4a)$/i, 'file name must be a bare audio name: ' + i.file);
  });
});
test('real index: titles are in one format, or are the Minshawi archive, or listed loose titles', () => {
  const loose = real.items.filter((i) => i.groupOrder === 5);
  real.items.filter((i) => i.groupOrder === 1 || i.groupOrder === 2).forEach((i) => assert.match(i.title, /^مجلس صحيح (مسلم|البخاري) رقم \d+( \(جزء \d+\))? · استراحة أهل الأثر$/));
  assert.equal(real.items.filter((i) => i.groupOrder === 3).length, 1);
  assert.equal(loose.length, 7);
  loose.forEach((i) => assert.equal(i.collection, 'misc'));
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
  assert.match(runtime, /function openVideoRow[\s\S]*startSeconds[\s\S]*&start=/);
  assert.match(runtime, /v3-video-close/);
  assert.match(runtime, /v3-video-share/);
  assert.match(runtime, /e\.key === 'Escape'\) closeVideoModal/);
  assert.match(runtime, /function openAudioRow/);
});

test('real index: the draft bucket the Telegram sync fills is declared hidden, so a draft entry never reaches the page', () => {
  const draft = (real.collections || []).find((c) => c.id === 'draft');
  assert.ok(draft && draft.hidden === true);
  const entry = { release: true, file: 'recrdings-000999.mp3', title: 'تسجيل غير واضح', collection: 'draft', group: null, groupOrder: 9, durationSeconds: 600 };
  const items = media.archiveAudioItems({ ...real, items: real.items.concat([entry]) });
  assert.ok(!items.some((i) => i.id === 'release:recrdings-000999.mp3'));
});
