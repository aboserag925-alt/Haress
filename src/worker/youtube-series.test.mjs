import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { seriesOf, episodeOf, groupArchive } from './youtube-series.js';
import { handleRequest } from './index.js';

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
    assert.deepEqual(g.series, [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم', kind: 'series', count: 1 }]);
    assert.equal(g.items[1].series, '');
  });
  it('puts debates and refutations in their own group, marked as debates', () => {
    assert.equal(seriesOf('مناظرة في الأسماء والصفات مع الشيعي أبو حسن العراقي'), 'munazarat');
    assert.equal(seriesOf('الرد على تخاريف عبدالله الشريف'), 'munazarat');
    assert.equal(seriesOf('تفنيد الشبهات وكشف البدع'), 'munazarat');
    // a teaching episode stays with its series even when the title also reads like a refutation
    assert.equal(seriesOf('شرح العقيدة الواسطية | الرد على شبهة الجهمية 12'), 'wasitiyya');
    const g = groupArchive([{ id: 'aaaaaaaaaaa', title: 'الرد على طعن أحمد الإمامي' }]);
    assert.deepEqual(g.series, [{ id: 'munazarat', name: 'المناظرات والحوارات', kind: 'debate', count: 1 }]);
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
    assert.equal(body.complete, true);
    assert.equal(body.series[0].id, 'muslim');
    assert.equal(calls.length, 2);
    assert.ok(!JSON.stringify(body).includes('key='));
  });
  it('continues across a page without public entries', async () => {
    const f = async (u) => u.includes('pageToken=T2') ? page(['bbbbbbbbbbb']) : page([], 'T2');
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), { YOUTUBE_API_KEY: 'k' }, f);
    const body = await res.json();
    assert.equal(body.complete, true);
    assert.equal(body.total, 1);
  });
  it('does not cache a partial archive if a later page fails', async () => {
    const f = async (u) => u.includes('pageToken=T2') ? new Response(null, { status: 503 }) : page(['aaaaaaaaaaa'], 'T2');
    const res = await handleRequest(new Request('https://x.test/api/youtube-archive'), { YOUTUBE_API_KEY: 'k' }, f);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    const body = await res.json();
    assert.equal(body.complete, false);
    assert.equal(body.total, 1);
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
