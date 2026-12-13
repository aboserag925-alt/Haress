import assert from 'node:assert/strict';
import test from 'node:test';
import { notifySeriesEpisode } from './notify-series-episode.mjs';

const params = { slug: 'majlis-123', appId: '00000000-0000-4000-8000-000000000001' };
const lesson = {
  slug: params.slug,
  title: 'درس جديد',
  seriesTag: 'haress_series_muslim',
  url: 'https://horrass96.com/v3/lesson/' + params.slug,
  kind: 'audio',
  mediaUrl: 'https://horrass96.com/audio.mp3',
  publishedAt: '2026-01-01'
};

test('preview validates the episode and does not send', async () => {
  const fetchImpl = async url => {
    assert.equal(url, 'https://horrass96.com/api/lesson/' + params.slug);
    return Response.json({ lesson });
  };
  const first = await notifySeriesEpisode({ ...params, fetchImpl });
  const repeat = await notifySeriesEpisode({ ...params, fetchImpl });
  assert.equal(first.dryRun, true);
  assert.deepEqual(first.payload.filters, [{ field: 'tag', key: lesson.seriesTag, relation: '=', value: '1' }]);
  assert.equal(first.payload.idempotency_key, repeat.payload.idempotency_key);
});

test('confirmed send targets push followers only and rejects unverifiable episodes', async () => {
  const fetchImpl = async (url, init) => {
    if (url.startsWith('https://horrass96.com/')) return Response.json({ lesson });
    assert.equal(url, 'https://api.onesignal.com/notifications?c=push');
    assert.equal(init.headers.Authorization, 'Key mock-key');
    const payload = JSON.parse(init.body);
    assert.equal(payload.target_channel, 'push');
    assert.equal(payload.filters[0].key, lesson.seriesTag);
    assert.equal(payload.included_segments, undefined);
    return Response.json({ id: 'mock-id' });
  };
  assert.deepEqual(await notifySeriesEpisode({ ...params, send: true, apiKey: 'mock-key', fetchImpl }),
    { dryRun: false, id: 'mock-id' });
  await assert.rejects(notifySeriesEpisode({ ...params, fetchImpl: async () => Response.json({
    lesson: { ...lesson, seriesTag: '' }
  }) }), /no verified series/);
});
