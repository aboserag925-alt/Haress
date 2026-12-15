'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = __dirname;
const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
const R = require('./lecture-recordings.js');

const audio = JSON.parse(read('archive-audio.json'));
const videos = JSON.parse(read('library-videos.json'));
const archive = JSON.parse(read('archive/archive-data.json'));
const GREAT = [{ id: 'lCNSMeE23Eo', title: 'عظماء الإسلام: الشيخ أحمد ديدات رحمه الله تعالى' }];
const index = R.buildIndex({ audio, videos, archive, greats: GREAT });

function table(source) {
  const start = source.indexOf('SERIES = [');
  assert.ok(start > 0, 'SERIES table not found');
  const body = source.slice(start, source.indexOf('\n  ];', start));
  return {
    ids: [...body.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1]),
    names: [...body.matchAll(/name:\s*'([^']+)'/g)].map((m) => m[1]),
    tests: [...body.matchAll(/test:\s*(\/(?:[^\/\\\n]|\\.)+\/[a-z]*)/g)].map((m) => m[1])
  };
}

test('the series table is the Worker table, so one series means the same thing everywhere', () => {
  const mine = table(read('lecture-recordings.js'));
  const worker = table(fs.readFileSync(path.join(dir, '..', '..', 'src', 'worker', 'youtube-series.js'), 'utf8'));
  assert.ok(mine.ids.length >= 9);
  assert.deepEqual(mine, worker);
});

test('every episode is a real link that the site already publishes', () => {
  const known = new Set();
  archive.subjects.forEach((subject) => {
    (subject.lessons || []).forEach((lesson) => {
      (lesson.resources || []).forEach((resource) => {
        if (/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(String(resource.url || ''))) known.add(resource.url);
      });
    });
  });
  Object.keys(videos.sections).forEach((section) => {
    Object.keys(videos.sections[section]).forEach((number) => {
      known.add('https://www.youtube.com/watch?v=' + videos.sections[section][number].id);
    });
  });
  audio.items.forEach((item) => {
    if (item.release === true && item.file) known.add('/audio/' + item.file);
    else if (item.identifier && item.file) known.add('https://archive.org/download/' + item.identifier + '/' + encodeURIComponent(item.file));
    if (item.kind === 'video' && item.youtubeId) known.add('https://www.youtube.com/watch?v=' + item.youtubeId);
  });
  GREAT.forEach((episode) => known.add('https://www.youtube.com/watch?v=' + episode.id));

  let counted = 0;
  Object.keys(index).forEach((id) => {
    index[id].forEach((episode) => {
      assert.ok(known.has(episode.url), 'episode not in the site data: ' + episode.url);
      assert.match(episode.url, /^(?:https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}|\/audio\/[A-Za-z0-9._-]+\.(?:mp3|m4a)|https:\/\/archive\.org\/download\/)/);
      assert.ok(episode.title && episode.title.trim());
      assert.ok(episode.kind === 'audio' || episode.kind === 'video');
      counted += 1;
    });
  });
  assert.ok(counted > 100, 'expected the archive series to carry real episodes, got ' + counted);
});

test('a link that is not a real YouTube video or a real audio file is dropped', () => {
  const built = R.buildIndex({
    archive: {
      subjects: [{ lessons: [{ title: 'شرح العقيدة الواسطية', resources: [
        { url: 'https://www.youtube.com/watch?v=f9lM2RUnFM0', title: 'شرح العقيدة الواسطية (2)' },
        { url: 'https://www.youtube.com/watch?v=short', title: 'معرف ناقص' },
        { url: 'https://evil.test/watch?v=f9lM2RUnFM0', title: 'نطاق آخر' },
        { url: 'javascript:alert(1)', title: 'سكربت' },
        { url: '', title: '' }
      ] }] }]
    },
    audio: { published: true, collections: [], items: [
      { release: true, file: '../../etc/passwd', title: 'مسار خارج المجلد', collection: 'muslim' },
      { release: true, file: 'majlis-012.mp3', title: 'مجلس صحيح مسلم رقم 2', group: 'مجلس قراءة صحيح مسلم', number: 2, collection: 'muslim' }
    ] }
  });
  assert.deepEqual(built.wasitiyya.map((e) => e.url), ['https://www.youtube.com/watch?v=f9lM2RUnFM0']);
  assert.deepEqual(built.muslim.map((e) => e.url), ['/audio/majlis-012.mp3']);
});

test('a lecture gets recordings only when its series is known and has links', () => {
  const wasitiyya = R.resolve({ title: 'شرح العقيدة الواسطية' }, index);
  assert.equal(wasitiyya.seriesId, 'wasitiyya');
  assert.ok(wasitiyya.total >= 5);
  assert.equal(wasitiyya.episodes.length, Math.min(wasitiyya.total, R.EPISODE_LIMIT));
  assert.equal(wasitiyya.more, Math.max(0, wasitiyya.total - R.EPISODE_LIMIT));
  assert.equal(R.resolve({ title: 'شرح صحيح الإمام مسلم' }, index).seriesId, 'muslim');
  const muslim = R.resolve({ title: 'شرح صحيح الإمام مسلم' }, index);
  assert.equal(muslim.episodes.length, R.EPISODE_LIMIT);
  assert.ok(muslim.more > 0);
  assert.equal(R.resolve({ title: 'عظماء الإسلام' }, index).seriesId, 'greats');
  assert.equal(R.resolve({ title: 'مناهج البيان في أصول التفسير وقواعد فهم القرآن' }, index).seriesId, 'manahij');
  /* لا مطابقة: لا سلسلة معروفة، ولا تُخترع واحدة. */
  assert.equal(R.resolve({ title: 'أصول الفقه' }, index), null);
  assert.equal(R.resolve({ title: 'منوعات ومقتطفات وحوارات' }, index), null);
  assert.equal(R.resolve({ title: 'محاضرة بلا عنوان معروف' }, index), null);
  assert.equal(R.resolve(null, index), null);
  assert.equal(R.resolve({ title: 'شرح العقيدة الواسطية' }, {}), null);
});

test('every lecture stays on the page and a series block never passes for its own recording', () => {
  const html = read('index.html');
  const runtime = read('v3-runtime.js');
  assert.match(html, /<script defer src="\/v3\/lecture-recordings\.js\?v=[\w-]+"><\/script>/);
  assert.ok(html.indexOf('lecture-recordings.js') < html.indexOf('v3-runtime.js'), 'the module loads before the runtime');
  assert.match(runtime, /window\.HaressLectureRecordings/);
  assert.match(runtime, /loadRecordings\(\)/);
  assert.match(runtime, /lecture-recordings-title/);
  /* لا تُحجب محاضرة: التنبيه الأصلي يبقى للمحاضرة التي لا تسجيل لها. */
  assert.match(runtime, /لم يُرفق تسجيل أو رابط بث لهذه المحاضرة/);
  assert.match(runtime, /'عدد المحاضرات: ' \+ arDigits\(items\.length\)/);
  assert.doesNotMatch(runtime, /ولا تُعرض/);
  assert.doesNotMatch(runtime, /leftOut/);
  /* العنوان «تسجيل السلسلة» أو «تسجيلات السلسلة»، ومعه ما يمنع قراءته كتسجيل المحاضرة. */
  assert.match(runtime, /'تسجيل السلسلة' : 'تسجيلات السلسلة'/);
  assert.match(runtime, /وليست تسجيل هذه المحاضرة/);
  assert.match(runtime, /تسجيلات من السلسلة نفسها، وليست تسجيل هذه المحاضرة\./);
  assert.match(runtime, /تشغيل تسجيل من السلسلة: /);
  assert.match(runtime, /مشاهدة تسجيل من السلسلة على يوتيوب: /);
  assert.match(runtime, /تسجيلًا آخر من السلسلة/);
  assert.doesNotMatch(runtime, /aria-label', 'تشغيل: '/, 'the play button must not read as this lecture\'s recording');
});

test('the audio list loads when /v3/lectures opens directly, not only on a nav click', () => {
  const preview = read('audio-preview.js');
  assert.match(preview, /addEventListener\('click', load\)/);
  assert.match(preview, /haress-v3:navigate/);
  assert.match(preview, /event\.detail === 'tgaudio'/);
});

test('the lectures without a recording are listed for the owner', () => {
  const doc = fs.readFileSync(path.join(dir, '..', '..', 'docs', 'lectures-without-recording.md'), 'utf8');
  assert.match(doc, /أصول الفقه/);
  assert.match(doc, /منوعات ومقتطفات وحوارات/);
  assert.match(doc, /ولا تُحجب أي محاضرة/);
});
