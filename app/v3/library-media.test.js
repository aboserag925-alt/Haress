const test = require('node:test');
const assert = require('node:assert/strict');
const media = require('./library-media.js');

const items = [
  { id: '1', title: 'شرح صحيح مسلم', sheikh: 'الشيخ أحمد', description: 'حديث', category: 'audio', uploadedAt: '2026-11-01T10:00:00Z', kind: 'audio', mimeType: 'audio/mpeg' },
  { id: '2', title: 'أصول التفسير', lecturer: 'الشيخ خالد', description: 'قرآن', category: 'video', uploadedAt: '2026-11-03T10:00:00Z', kind: 'video', mimeType: 'video/mp4' },
  { id: '3', title: 'كتاب العقيدة', author: 'الشيخ أحمد', description: 'متن علمي', category: 'books', uploadedAt: '2026-11-02T10:00:00Z', kind: 'document' }
];

test('search matches title, sheikh, description and category, ignoring Arabic diacritics', () => {
  assert.deepEqual(media.search(items, 'صحيح').map(x => x.id), ['1']);
  assert.deepEqual(media.search(items, 'خالد').map(x => x.id), ['2']);
  assert.deepEqual(media.search(items, 'قُرآن').map(x => x.id), ['2']);
  assert.deepEqual(media.search(items, 'كتب').map(x => x.id), []);
  assert.deepEqual(media.search(items, 'books').map(x => x.id), ['3']);
  assert.deepEqual(media.search(items, 'video').map(x => x.id), ['2']);
});

test('category and sheikh filters combine without losing API categories', () => {
  assert.deepEqual(media.filterSort(items, { category: 'audio', sheikh: 'الشيخ أحمد' }).map(x => x.id), ['1']);
  assert.deepEqual(media.unique(items.map(x => x.category)), ['audio', 'video', 'books']);
  assert.deepEqual(media.filterSort(items, { category: 'all', sheikh: 'all' }).length, 3);
});

test('sorts newest first by default and alphabetically by name on request', () => {
  assert.deepEqual(media.filterSort(items, {}).map(x => x.id), ['2', '3', '1']);
  assert.deepEqual(media.filterSort(items, { sort: 'name' }).map(x => x.id), ['2', '1', '3']);
});

test('detects audio and video from type, MIME or URL without loading a source', () => {
  assert.equal(media.mediaType({ kind: 'audio' }), 'audio');
  assert.equal(media.mediaType({ mimeType: 'video/webm' }), 'video');
  assert.equal(media.mediaType({ url: 'https://cdn.example/lesson.mp3' }), 'audio');
  assert.equal(media.mediaType({ recording_url: 'https://cdn.example/lesson.mp4' }), 'video');
  assert.equal(media.mediaType({ url: 'https://youtu.be/abc123' }), 'video');
  assert.equal(media.mediaType({ url: 'https://cdn.example/book.pdf' }), 'document');
});

test('formats duration and isolates saved playback position by item id', () => {
  assert.equal(media.durationLabel({ durationSeconds: 125 }), '2:05');
  assert.equal(media.durationLabel({ duration_seconds: 125 }), '2:05');
  assert.equal(media.durationLabel({}), 'غير محددة');
  assert.equal(media.progressKey('lecture-1'), 'haress-media-progress-v1:lecture-1');
  assert.notEqual(media.progressKey('lecture-1'), media.progressKey('lecture-2'));
});

test('public GET list accepts an empty list and rejects API failures or invalid payloads', async () => {
  const empty = await media.fetchList(async (url, init) => {
    assert.equal(init.method, 'GET');
    assert.equal(init.credentials, 'omit');
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  }, '/api/library');
  assert.deepEqual(empty, []);
  await assert.rejects(() => media.fetchList(async () => new Response('{}', { status: 503 }), '/api/lectures'));
  await assert.rejects(() => media.fetchList(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }), '/api/library'));
});

test('archive audio index: hidden until published is true, links point at archive.org download URLs', () => {
  const entry = { identifier: 'sharh-sahih-muslim-01', file: 'majlis 01.mp3', title: 'شرح صحيح مسلم - المجلس 1', sheikh: 'د. خالد الحارس', book: 'صحيح مسلم', part: 'الجزء 1', durationSeconds: 7200 };
  assert.deepEqual(media.archiveAudioItems({ published: false, items: [entry] }), []);
  assert.deepEqual(media.archiveAudioItems({ items: [entry] }), []);
  assert.deepEqual(media.archiveAudioItems(null), []);
  const out = media.archiveAudioItems({ published: true, items: [entry] });
  assert.equal(out.length, 1);
  assert.equal(out[0].url, 'https://archive.org/download/sharh-sahih-muslim-01/majlis%2001.mp3');
  assert.equal(out[0].detailsUrl, 'https://archive.org/details/sharh-sahih-muslim-01');
  assert.equal(media.mediaType(out[0]), 'audio');
  assert.equal(out[0].description, 'صحيح مسلم · الجزء 1');
  assert.equal(media.durationLabel(out[0]), '120:00');
});

test('archive audio index: rejects bad identifiers, paths and non-audio files', () => {
  const bad = [
    { identifier: '../x', file: 'a.mp3', title: 't' },
    { identifier: 'ok-id', file: '../a.mp3', title: 't' },
    { identifier: 'ok-id', file: 'a.exe', title: 't' },
    { identifier: 'ok-id', file: 'a.mp3', title: '' },
    { identifier: 'ok-id/evil', file: 'a.mp3', title: 't' }
  ];
  assert.deepEqual(media.archiveAudioItems({ published: true, items: bad }), []);
});

test('release-hosted audio: URL is built from the file name, never taken from the data file', () => {
  const ok = { release: true, file: 'majlis-003.mp3', title: 'مجلس 3', durationSeconds: 5926, number: 3 };
  const evil = [
    { release: true, file: '../majlis-003.mp3', title: 't' },
    { release: true, file: 'majlis-003.exe', title: 't' },
    { release: true, file: 'https://evil.example/majlis-003.mp3', title: 't' },
    { release: true, file: 'majlis-003.mp3', title: '' },
    { release: true, file: 'a.mp3', title: 't', url: 'https://evil.example/a.mp3' }
  ];
  assert.deepEqual(media.archiveAudioItems({ published: false, items: [ok] }), []);
  const out = media.archiveAudioItems({ published: true, items: [ok].concat(evil) });
  assert.equal(out.length, 1);
  assert.equal(out[0].url, '/audio/majlis-003.mp3');
  assert.equal(out[0].id, 'release:majlis-003.mp3');
  assert.equal(out[0].mimeType, 'audio/mpeg');
  assert.equal(media.mediaType(out[0]), 'audio');
  assert.equal(media.archiveAudioItems({ published: true, items: [{ release: true, file: 'majlis-012.m4a', title: 't' }] })[0].mimeType, 'audio/mp4');
});

test('shipped archive index is published (user approved Dec 3 2026) and every listed item reaches the page', () => {
  const data = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, 'archive-audio.json'), 'utf8'));
  assert.equal(data.published, true);
  assert.equal(data.collections.filter((c) => c.hidden === true && c.id !== 'draft').length, 0, 'no section stays hidden: the loose recordings were approved for publishing on Dec 10 2026 (only the Telegram sync draft bucket of unverified titles is hidden)');
  assert.equal(media.archiveAudioItems(data).length, data.items.length);
  const misc = data.collections.filter((c) => c.id === 'misc')[0];
  assert.equal(misc.title, 'مجالس ومقاطع متفرقة');
  const groups = media.groupItems(media.archiveAudioItems(data));
  assert.equal(groups.filter((g) => g.id === 'misc')[0].items.length, 7);
});

test('majlis 72 is a video entry that opens at the majlis itself (startSeconds)', () => {
  const data = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, 'archive-audio.json'), 'utf8'));
  const rows = media.archiveAudioItems(data);
  const entry = rows.filter((r) => r.collection === 'muslim' && r.number === 72)[0];
  assert.ok(entry, 'muslim 72 is in the library');
  assert.equal(entry.kind, 'video');
  assert.equal(entry.youtubeId, 'sL3WCpcGkII');
  assert.equal(entry.startSeconds, 770);
  assert.equal(entry.durationSeconds, 7168);
  const series = media.sequence(rows.filter((r) => r.collection === 'muslim'));
  const gap = series.filter((row) => row.missingNumber === 72 || (row.number === 72));
  assert.ok(gap.length > 0, 'number 72 is no longer a gap');
});

test('a numbered series keeps every number in order and marks the missing ones', () => {
  const rows = media.sequence([
    { id: 'a', number: 1, part: 0, title: 'المجلس الأول' },
    { id: 'b', number: 3, part: 0, title: 'المجلس الثالث' },
    { id: 'c', number: 3, part: 2, title: 'المجلس الثالث جزء ٢' },
    { id: 'd', number: 0, title: 'مادة بلا رقم' }
  ]);
  assert.deepEqual(rows.map(r => (r.gap ? 'gap' + r.number : r.item.id)), ['a', 'gap2', 'b', 'c', 'd']);
});

test('a series without numbers is left exactly as it came', () => {
  const rows = media.sequence([{ id: 'x', title: 'أ' }, { id: 'y', title: 'ب' }]);
  assert.deepEqual(rows.map(r => r.item.id), ['x', 'y']);
  assert.equal(rows.some(r => r.gap), false);
  assert.deepEqual(media.sequence([]), []);
});
