import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { seriesOf, episodeOf, groupArchive } from './youtube-series.js';
import { handleRequest, parseIsoDuration } from './index.js';
import { resetYoutubeSnapshotCache } from './youtube-snapshot.js';

describe('youtube series grouping', () => {
  it('groups only titles that name a series', () => {
    assert.equal(seriesOf('مجلس قراءة وشرح صحيح مسلم 71'), 'muslim');
    assert.equal(seriesOf('مجلس قراءة صحيح صحيح مسلم 63'), 'muslim');
    assert.equal(seriesOf('شرح العقيدة الواسطية محاضرة 15'), 'wasitiyya');
    assert.equal(seriesOf('عظماء الإسلام // السلطان عبد الحميد الثاني'), 'greats');
    assert.equal(seriesOf('مَنَاهِجُ البَيَان (6) | أُصُولُ التَّفْسِيرِ'), 'manahij');
    assert.equal(seriesOf('الخليفة الذي ضحى بالخلافة لأجل فلسطين'), '');
    assert.equal(seriesOf('قواعد عقائد أهل السنة والجماعة مع شرح العقيدة الواسطية'), 'qawaid');
  });
  it('reads the episode number and ignores hashtags', () => {
    assert.equal(episodeOf('مجلس قراءة وشرح صحيح مسلم 71'), 71);
    assert.equal(episodeOf('شرح العقيدة الواسطية | تأصيل بالدليل10'), 10);
    assert.equal(episodeOf('شرح كتاب منارات المحدثين (1)'), 1);
    assert.equal(episodeOf('عظماء الإسلام #2026'), null);
  });
  it('counts series and leaves unmatched videos ungrouped', () => {
    const g = groupArchive([{ id: 'aaaaaaaaaaa', title: 'مجلس قراءة صحيح مسلم 5' }, { id: 'bbbbbbbbbbb', title: 'درس عام' }]);
    assert.deepEqual(g.series, [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم', short: 'صحيح مسلم', kind: 'series', count: 1 }]);
    assert.equal(g.items[1].series, '');
  });
  it('puts debates and refutations in their own group, marked as debates', () => {
    assert.equal(seriesOf('مناظرة في الأسماء والصفات مع الشيعي أبو حسن العراقي'), 'munazarat');
    assert.equal(seriesOf('الرد على تخاريف عبدالله الشريف'), 'munazarat');
    assert.equal(seriesOf('تفنيد الشبهات وكشف البدع'), 'munazarat');
    // a teaching episode stays with its series even when the title also reads like a refutation
    assert.equal(seriesOf('شرح العقيدة الواسطية | الرد على شبهة الجهمية 12'), 'wasitiyya');
    const g = groupArchive([{ id: 'aaaaaaaaaaa', title: 'الرد على طعن أحمد الإمامي' }]);
    assert.deepEqual(g.series, [{ id: 'munazarat', name: 'المناظرات والحوارات', short: 'مناظرات', kind: 'debate', count: 1 }]);
  });
});

describe('video lengths', () => {
  it('reads the ISO length YouTube returns', () => {
    assert.equal(parseIsoDuration('PT49M14S'), 2954);
    assert.equal(parseIsoDuration('PT1H49M17S'), 6557);
    assert.equal(parseIsoDuration('PT1H'), 3600);
    assert.equal(parseIsoDuration('P0D'), 0, 'a live or empty length is no length');
    assert.equal(parseIsoDuration(''), 0);
    assert.equal(parseIsoDuration('nonsense'), 0);
  });
  it('asks the videos endpoint for real lengths in batches and keeps the key out of the answer', async () => {
    const seen = [];
    const playlist = (ids, next) => new Response(JSON.stringify({ nextPageToken: next, items: ids.map((id, n) => ({ snippet: { title: 'مجلس قراءة صحيح مسلم ' + (n + 1), publishedAt: '2026-01-01T00:00:00Z', resourceId: { videoId: id } } })) }), { status: 200 });
    const f = async (u) => {
      const url = String(u);
      seen.push(url);
      if (url.includes('/videos?')) {
        const ids = new URL(url).searchParams.get('id').split(',');
        return new Response(JSON.stringify({ items: ids.map((id, n) => ({ id, contentDetails: { duration: n === 0 ? 'PT49M14S' : 'PT1H2M3S' } })) }), { status: 200 });
      }
      return playlist(['aaaaaaaaaaa', 'bbbbbbbbbbb'], '');
    };
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), { YOUTUBE_API_KEY: 'SECRETKEY' }, f);
    const text = await res.text();
    const body = JSON.parse(text);
    assert.deepEqual(body.items.map((i) => i.durationSeconds), [2954, 3723], 'every card gets its own real length');
    assert.ok(!text.includes('SECRETKEY'));
    assert.ok(seen.some((u) => u.includes('part=contentDetails')));
    assert.ok(seen.some((u) => decodeURIComponent(u).includes('id=aaaaaaaaaaa,bbbbbbbbbbb')), 'ids are batched, one call per 50');
  });
  it('still returns the shelf when the length call fails', async () => {
    const playlist = () => new Response(JSON.stringify({ items: [{ snippet: { title: 'درس', publishedAt: '2026-01-01T00:00:00Z', resourceId: { videoId: 'aaaaaaaaaaa' } } }] }), { status: 200 });
    const f = async (u) => String(u).includes('/videos?') ? new Response('{}', { status: 403 }) : playlist();
    const body = await (await handleRequest(new Request('https://x.test/api/youtube-archive'), { YOUTUBE_API_KEY: 'k' }, f)).json();
    assert.equal(body.ok, true);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].durationSeconds, 0);
  });
});

describe('/api/youtube-archive', () => {
  const page = (ids, next) => new Response(JSON.stringify({ nextPageToken: next, items: ids.map((id, n) => ({ snippet: { title: 'مجلس قراءة صحيح مسلم ' + (n + 1), publishedAt: '2026-01-01T00:00:00Z', resourceId: { videoId: id } } })) }), { status: 200 });
  it('walks every page, groups, and dedupes', async () => {
    const calls = [];
    const f = async (u) => { calls.push(u); return u.includes('pageToken=T2') ? page(['bbbbbbbbbbb', 'aaaaaaaaaaa']) : page(['aaaaaaaaaaa'], 'T2'); };
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), { YOUTUBE_API_KEY: 'k' }, f);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.total, 2);
    assert.equal(body.series[0].id, 'muslim');
    assert.equal(calls.filter((u) => String(u).includes('/playlistItems')).length, 2, 'two playlist pages');
    assert.equal(calls.filter((u) => String(u).includes('/videos?')).length, 1, 'one batched length call for the page');
    assert.equal(body.items[0].durationSeconds, 0, 'no length when the API gives none');
    assert.ok(!JSON.stringify(body).includes('key='));
  });
  it('says so plainly without a key and returns no videos', async () => {
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), {}, async () => { throw new Error('no network'); });
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'youtube_api_unavailable');
    assert.deepEqual(body.items, []);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });
  it('rejects POST', async () => {
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive', { method: 'POST' }), {}, async () => null);
    assert.equal(res.status, 405);
  });
});

describe('اللقطة المنشورة تثبّت الأرشيف', () => {
  const SNAPSHOT = {
    channelId: 'UCV5OsYvO1DU44VcmhYSIe7w',
    series: [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم' }],
    items: [
      { id: 'ccccccccccc', title: 'مجلس قراءة صحيح مسلم 51', published: '2026-11-20', durationSeconds: 3600, series: 'muslim', episode: 51 },
      { id: 'ddddddddddd', title: 'مجلس قراءة صحيح مسلم 52', published: '2026-11-21', durationSeconds: 3700, series: 'muslim', episode: 52 },
      { id: 'eeeeeeeeeee', title: 'مجلس قراءة صحيح مسلم 53', published: '2026-11-22', durationSeconds: 3800, series: 'muslim', episode: 53 }
    ]
  };
  const snapshotEnv = (key) => ({
    YOUTUBE_API_KEY: key,
    ASSETS: {
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === '/v3/youtube-archive.json') return new Response(JSON.stringify(SNAPSHOT), { status: 200, headers: { 'Content-Type': 'application/json' } });
        return new Response('not found', { status: 404 });
      }
    }
  });
  const page = (ids, next) => new Response(JSON.stringify({ nextPageToken: next, items: ids.map((id, n) => ({ snippet: { title: 'مجلس قراءة صحيح مسلم ' + (n + 1), publishedAt: '2026-01-01T00:00:00Z', resourceId: { videoId: id } } })) }), { status: 200 });

  it('الردّ الناقص يُكمل من اللقطة ولا يُخزَّن ست ساعات', async () => {
    resetYoutubeSnapshotCache();
    const f = async (u) => (String(u).includes('pageToken=T2') ? new Response('{}', { status: 403 }) : page(['aaaaaaaaaaa'], 'T2'));
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), snapshotEnv('k'), f);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.stale, true);
    assert.equal(body.source, 'api+snapshot');
    assert.equal(body.total, 4, 'فيديو واحد من الـAPI + ثلاثة في اللقطة');
    assert.deepEqual(body.items.map((i) => i.id).sort(), ['aaaaaaaaaaa', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee']);
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=300');
    const stored = body.items.find((i) => i.id === 'ccccccccccc');
    assert.equal(stored.durationSeconds, 3600, 'المدة تُقرأ من اللقطة بلا نداء إضافي');
  });

  it('حين يفشل الـAPI كله تبقى القناة كلها من اللقطة', async () => {
    resetYoutubeSnapshotCache();
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), snapshotEnv('k'), async () => new Response('{}', { status: 403 }));
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.stale, true);
    assert.equal(body.total, 3);
    assert.equal(body.items[0].url.startsWith('https://www.youtube.com/watch?v='), true);
  });

  it('الردّ الكامل يُخزَّن ست ساعات، واللقطة تبقى أرضية تحته', async () => {
    resetYoutubeSnapshotCache();
    const f = async () => page(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), snapshotEnv('k'), f);
    const body = await res.json();
    assert.equal(body.source, 'api+snapshot');
    assert.equal(body.stale, false);
    assert.equal(body.total, 5, 'اثنان من الـAPI وثلاثة في اللقطة لا يظهرون في قائمته');
    assert.deepEqual(body.items.map((i) => i.id).sort(), ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee']);
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=21600');
  });
});
