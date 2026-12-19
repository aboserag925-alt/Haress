const { readPage } = require('../page-source.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = readPage(path.join(__dirname, 'index.html'));
const src = fs.readFileSync(path.join(__dirname, 'audio-preview.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const A = require('./audio-preview.js');
test('published, section hidden until script shows it, wired', () => {
  assert.equal(A.isPublished(), true);
  assert.match(html, /<section id="tgaudio" hidden/);
  assert.match(html, /id="t12"[^>]*hidden/);
  assert.match(html, /<details id="tgaudioBox"/);
  assert.match(runtime, /'tgaudio'\]/);
  assert.match(html, /audio-preview\.js\?v=/);
});
test('the list comes from the site’s own audio index, never Telegram', () => {
  assert.equal(A.AUDIO_URL, '/v3/archive-audio.json');
  assert.doesNotMatch(src, /t\.me|telegram-library|api\/telegram/i);
  assert.doesNotMatch(html, /تُفتح التسجيلات في تليجرام|رابط المصدر على القناة العامة في تيليجرام/);
  assert.doesNotMatch(runtime, /المصدر على تيليجرام/);
});
test('only recordings the site can play itself are listed', () => {
  const base = { title: 'مجلس 1', number: 1, part: 0, groupOrder: 0 };
  const out = A.playable([
    Object.assign({}, base, { url: '/audio/majalis-001.mp3' }),
    Object.assign({}, base, { title: 'من الأرشيف', url: 'https://archive.org/download/audios/m.mp3' }),
    Object.assign({}, base, { title: 'تيليجرام', url: 'https://t.me/horaseosona/12' }),
    Object.assign({}, base, { title: 'موقع آخر', url: 'https://evil.test/a.mp3' }),
    Object.assign({}, base, { title: 'مسار غريب', url: '/audio/../x.mp3' }),
    Object.assign({}, base, { title: '', url: '/audio/majalis-002.mp3' })
  ]);
  assert.deepEqual(out.map((i) => i.title), ['مجلس 1', 'من الأرشيف']);
});
test('rows play in place: an audio element, no link out, no storage, no payment code', () => {
  assert.match(src, /createElement\('audio'\)/);
  assert.match(src, /audio\.controls = true/);
  assert.doesNotMatch(src, /target\s*=\s*'_blank'/);
  assert.doesNotMatch(src, /localStorage|sessionStorage|supabase|paymob/i);
});
test('sortItems: collection, then majlis number, then part', () => {
  const mk = (groupOrder, number, part, title) => ({ title, url: '/audio/x.mp3', groupOrder, number, part });
  const out = A.sortItems([
    mk(1, 2, 0, 'مسلم ٢'), mk(1, 10, 0, 'مسلم ١٠'), mk(1, 3, 2, 'مسلم ٣ جزء ٢'),
    mk(1, 3, 1, 'مسلم ٣ جزء ١'), mk(0, 147, 0, 'البخاري ١٤٧')
  ]);
  assert.deepEqual(out.map((i) => i.title), ['البخاري ١٤٧', 'مسلم ٢', 'مسلم ٣ جزء ١', 'مسلم ٣ جزء ٢', 'مسلم ١٠']);
});
test('itemsFrom uses the library module, and falls back to the index alone', () => {
  const data = {
    published: true,
    collections: [{ id: 'bukhari', title: 'صحيح البخاري', order: 0 }],
    items: [
      { title: 'مجلس ١', collection: 'bukhari', number: 1, part: 0, durationSeconds: 300, release: true, file: 'majalis-001.mp3' },
      { title: 'مسودة', collection: 'draft', number: 2, release: true, file: 'draft-002.mp3' },
      { title: 'بلا ملف', collection: 'bukhari', number: 3, release: false, file: '' }
    ]
  };
  const media = { archiveAudioItems: () => [{ title: 'من المكتبة', url: '/audio/majalis-009.mp3', groupOrder: 0, number: 9, part: 0 }] };
  global.window = { HaressLibraryMedia: media };
  try { assert.deepEqual(A.itemsFrom(data).map((i) => i.title), ['من المكتبة']); } finally { delete global.window; }
  const fallback = A.itemsFrom(data);
  assert.deepEqual(fallback.map((i) => i.title), ['مجلس ١', 'مسودة']);
  assert.equal(fallback[0].url, '/audio/majalis-001.mp3');
  assert.deepEqual(A.itemsFrom({ published: false, items: data.items }), []);
});

test('duration reads h:mm:ss past an hour, so it matches the player', () => {
  assert.equal(A.durationText({ durationSeconds: 4526 }), '1:15:26');
  assert.equal(A.durationText({ durationSeconds: 5168 }), '1:26:08');
  assert.equal(A.durationText({ durationSeconds: 3122 }), '52:02');
  assert.equal(A.durationText({ durationSeconds: 59 }), '0:59');
  assert.equal(A.durationText({ durationSeconds: 0 }), '');
  assert.equal(A.durationText({}), '');
});

test('one player at a time: starting a recording stops the one already playing', () => {
  assert.match(src, /function stopActive/);
  assert.match(src, /stopActive\(null\);/);
  assert.match(src, /audio\.parentNode\.removeChild\(audio\)/);
  assert.match(src, /audio\.addEventListener\('ended'/);
});

test('fallback reader also skips a hidden collection', () => {
  const data = { published: true, collections: [{ id: 'draft', hidden: true }], items: [
    { release: true, file: 'recrdings-000999.mp3', title: 'مسودة', collection: 'draft' },
    { release: true, file: 'majlis-001.mp3', title: 'مجلس' }
  ] };
  assert.deepEqual(A.itemsFrom(data).map((i) => i.title), ['مجلس']);
});
