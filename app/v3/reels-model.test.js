const test = require('node:test');
const assert = require('node:assert/strict');
const reels = require('./reels-model.js');

const row = {
  id: 'jYFxlHRRjcQ',
  title: 'مجلس قراءة وشرح صحيح مسلم 71',
  published: '2026-12-02T19:00:00Z',
  durationSeconds: 3912,
  thumbnail: 'https://i.ytimg.com/vi/jYFxlHRRjcQ/hqdefault.jpg'
};

test('صف صالح يتحوّل إلى ريل برابط درس داخل الموقع', () => {
  const reel = reels.reelOf(row);
  assert.equal(reel.id, 'jYFxlHRRjcQ');
  assert.equal(reel.lesson, '/v3/lesson/youtube-jYFxlHRRjcQ');
  assert.equal(reel.url, 'https://www.youtube.com/watch?v=jYFxlHRRjcQ');
  assert.equal(reel.durationSeconds, 3912);
});

test('معرّف ناقص أو عنوان فيديو خاص أو صورة ليست https لا يمر', () => {
  assert.equal(reels.reelOf({ id: 'bad', title: 'x' }), null);
  assert.equal(reels.reelOf({ id: 'jYFxlHRRjcQ', title: 'Private video' }), null);
  assert.equal(reels.reelOf({ id: 'jYFxlHRRjcQ', title: '   ' }), null);
  assert.equal(reels.reelOf(null), null);
  assert.equal(reels.reelOf({ id: 'jYFxlHRRjcQ', title: 'درس', thumbnail: 'http://x/y.jpg' }).thumbnail,
    'https://i.ytimg.com/vi/jYFxlHRRjcQ/maxresdefault.jpg');
  assert.equal(reels.thumbFallback('jYFxlHRRjcQ'), 'https://i.ytimg.com/vi/jYFxlHRRjcQ/hqdefault.jpg');
});

test('الردّ يُنقّى من التكرار ويعيد رمز الصفحة الصالح وحده', () => {
  const payload = reels.parsePayload({
    ok: true,
    items: [row, { ...row }, { id: 'bad' }, { id: 'abcdefghijk', title: 'درس آخر' }],
    nextPageToken: 'CDIQAA'
  });
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.items.map((item) => item.id), ['jYFxlHRRjcQ', 'abcdefghijk']);
  assert.equal(payload.nextPageToken, 'CDIQAA');
  assert.equal(reels.parsePayload({ items: [], nextPageToken: 'a b c' }).nextPageToken, '');
  assert.deepEqual(reels.parsePayload('not json').items, []);
  assert.equal(reels.parsePayload({ ok: false, error: 'youtube_api_unavailable' }).ok, false);
});

test('التنقل لا يخرج عن حدود القائمة', () => {
  assert.equal(reels.clampIndex(-3, 5), 0);
  assert.equal(reels.clampIndex(9, 5), 4);
  assert.equal(reels.clampIndex(2, 0), 0);
  assert.equal(reels.step(0, -1, 5), 0);
  assert.equal(reels.step(4, 1, 5), 4);
  assert.equal(reels.step(1, 2, 5), 3);
});

test('طلب الصفحة التالية يبدأ قبل آخر أربعة ريلز', () => {
  assert.equal(reels.shouldFetchMore(19, 24), false);
  assert.equal(reels.shouldFetchMore(20, 24), true);
  assert.equal(reels.shouldFetchMore(23, 24), true);
  assert.equal(reels.shouldFetchMore(0, 0), false);
});

test('العدّاد والتاريخ والمدة بالعربية', () => {
  assert.equal(reels.positionLabel(0, 24), '١ من ٢٤');
  assert.equal(reels.positionLabel(23, 24), '٢٤ من ٢٤');
  assert.equal(reels.positionLabel(0, 0), '');
  assert.equal(reels.durationLabel(3912), '1:05:12');
  assert.equal(reels.durationLabel(75), '1:15');
  assert.equal(reels.durationLabel(0), '');
  assert.equal(reels.formatDate('not a date'), '');
  assert.match(reels.formatDate('2026-12-02T19:00:00Z'), /٢٠٢٦/);
  assert.equal(reels.metaLine({ published: '2026-12-02T19:00:00Z', durationSeconds: 75 }),
    reels.formatDate('2026-12-02T19:00:00Z') + ' · المدة ١:١٥');
});

test('رابط المشغّل لا يحمل إلا معرّفًا صحيحًا', () => {
  assert.equal(reels.embedUrl('bad'), '');
  assert.ok(reels.embedUrl('jYFxlHRRjcQ', true).startsWith('https://www.youtube-nocookie.com/embed/jYFxlHRRjcQ?'));
  assert.ok(reels.embedUrl('jYFxlHRRjcQ', true).includes('autoplay=1'));
  assert.ok(!reels.embedUrl('jYFxlHRRjcQ', false).includes('autoplay'));
});
