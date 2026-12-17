import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { parseReelsItems, reelThumbnail, reelsRoute, REELS_TTL_SECONDS } from './reels-api.js';

const CHANNEL = 'UCV5OsYvO1DU44VcmhYSIe7w';
const KEY = 'TESTKEY123';

const playlist = {
  nextPageToken: 'CDIQAA',
  items: [
    { snippet: { title: 'مجلس قراءة وشرح صحيح مسلم ٧١', publishedAt: '2026-12-02T19:00:00Z', resourceId: { videoId: 'jYFxlHRRjcQ' }, thumbnails: { high: { url: 'https://i.ytimg.com/vi/jYFxlHRRjcQ/hqdefault.jpg' } } } },
    { snippet: { title: 'Private video', publishedAt: '2026-12-01T00:00:00Z', resourceId: { videoId: 'abcdefghijk' } } },
    { snippet: { title: 'قادم قريبًا', publishedAt: '2026-12-03T00:00:00Z', liveBroadcastContent: 'upcoming', resourceId: { videoId: 'zzzzzzzzzzz' } } },
    { snippet: { title: 'x', publishedAt: '2026-12-01T00:00:00Z', resourceId: { videoId: 'bad' } } }
  ]
};
const videos = { items: [{ id: 'jYFxlHRRjcQ', contentDetails: { duration: 'PT1H5M12S' } }] };

function fakeFetch(calls, options = {}) {
  return async (url) => {
    const href = String(url);
    calls.push(href);
    if (options.fail) return new Response('{}', { status: 500 });
    if (href.includes('/playlistItems')) return new Response(JSON.stringify(playlist), { status: 200 });
    if (href.includes('/videos')) return new Response(JSON.stringify(videos), { status: 200 });
    return new Response('{}', { status: 404 });
  };
}

describe('reels API', () => {
  it('parses only real, playable videos and skips private or upcoming ones', () => {
    const items = parseReelsItems(playlist);
    assert.deepEqual(items.map((item) => item.id), ['jYFxlHRRjcQ']);
    assert.equal(items[0].title, 'مجلس قراءة وشرح صحيح مسلم ٧١');
    assert.deepEqual(parseReelsItems(null), []);
  });

  it('only trusts thumbnails from YouTube and falls back to the id', () => {
    assert.equal(reelThumbnail({ thumbnails: { high: { url: 'https://evil.test/x.jpg' } } }, 'jYFxlHRRjcQ'),
      'https://i.ytimg.com/vi/jYFxlHRRjcQ/hqdefault.jpg');
    assert.equal(reelThumbnail({ thumbnails: { high: { url: 'https://i.ytimg.com/vi/jYFxlHRRjcQ/maxres.jpg' } } }, 'jYFxlHRRjcQ'),
      'https://i.ytimg.com/vi/jYFxlHRRjcQ/maxres.jpg');
  });

  it('lists the channel uploads with real durations, a lesson link and a cached response', async () => {
    const calls = [];
    const env = { YOUTUBE_API_KEY: KEY };
    const res = await handleRequest(new Request('https://x.test/api/reels?limit=10'), env, fakeFetch(calls));
    const text = await res.text();
    const body = JSON.parse(text);
    assert.equal(body.ok, true);
    assert.equal(body.count, 1);
    assert.equal(body.items[0].durationSeconds, 3912);
    assert.equal(body.items[0].lesson, '/v3/lesson/youtube-jYFxlHRRjcQ');
    assert.equal(body.items[0].url, 'https://www.youtube.com/watch?v=jYFxlHRRjcQ');
    assert.equal(body.nextPageToken, 'CDIQAA');
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=' + REELS_TTL_SECONDS);
    assert.ok(calls[0].includes('playlistId=UUV5OsYvO1DU44VcmhYSIe7w'));
    assert.ok(calls[0].includes('maxResults=50'));
    assert.ok(!text.includes(KEY), 'the API key never reaches the response');
  });

  it('passes a valid page token upstream and drops a malformed one', async () => {
    const calls = [];
    await handleRequest(new Request('https://x.test/api/reels?page=CDIQAA'), { YOUTUBE_API_KEY: KEY }, fakeFetch(calls));
    assert.ok(calls[0].includes('pageToken=CDIQAA'));
    calls.length = 0;
    await handleRequest(new Request('https://x.test/api/reels?page=%20bad%20token'), { YOUTUBE_API_KEY: KEY }, fakeFetch(calls));
    assert.ok(!calls[0].includes('pageToken='));
  });

  it('clamps the limit between one and fifty', async () => {
    const calls = [];
    await handleRequest(new Request('https://x.test/api/reels?limit=500'), { YOUTUBE_API_KEY: KEY }, fakeFetch(calls));
    assert.ok(calls.length >= 1);
    const body = await (await reelsRoute(new Request('https://x.test/api/reels?limit=500'), { YOUTUBE_API_KEY: KEY }, fakeFetch([]), { channelId: CHANNEL })).json();
    assert.equal(body.count, 1);
    const zero = await (await reelsRoute(new Request('https://x.test/api/reels?limit=0'), { YOUTUBE_API_KEY: KEY }, fakeFetch([]), { channelId: CHANNEL })).json();
    assert.equal(zero.ok, true);
  });

  it('says plainly when the key or the channel is missing', async () => {
    const noKey = await (await handleRequest(new Request('https://x.test/api/reels'), {}, fakeFetch([]))).json();
    assert.equal(noKey.ok, false);
    assert.equal(noKey.error, 'youtube_api_unavailable');
    assert.deepEqual(noKey.items, []);
    const noChannel = await (await reelsRoute(new Request('https://x.test/api/reels'), { YOUTUBE_API_KEY: KEY }, fakeFetch([]), {})).json();
    assert.equal(noChannel.ok, false);
    assert.equal(noChannel.error, 'channel_unavailable');
  });

  it('does not cache a failed upstream call and rejects other methods', async () => {
    const res = await handleRequest(new Request('https://x.test/api/reels'), { YOUTUBE_API_KEY: KEY }, fakeFetch([], { fail: true }));
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, 'youtube_unavailable');
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    const post = await handleRequest(new Request('https://x.test/api/reels', { method: 'POST' }), { YOUTUBE_API_KEY: KEY }, fakeFetch([]));
    assert.equal(post.status, 405);
  });

  it('sends /reels to the clean /v3/reels page and leaves /v3/reels to Assets', async () => {
    const seen = [];
    const env = { ASSETS: { fetch: async (request) => {
      seen.push(new URL(request.url).pathname);
      return new Response('<!doctype html><html lang="ar" dir="rtl"><body>reels</body></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    } } };
    /* /reels عنوان قصير: تحويل إلى العنوان النظيف، لا إعادة كتابة إلى *.html — Assets يحوّل
       *.html إلى عنوانه النظيف، فتكون إعادة الكتابة حلقة تحويل لا تنتهي (حادثة الإنتاج 2026-12-17). */
    for (const path of ['/reels', '/reels/']) {
      const res = await handleRequest(new Request('https://x.test' + path), env, fakeFetch([]));
      assert.equal(res.status, 307, path);
      assert.equal(new URL(res.headers.get('location')).pathname, '/v3/reels');
    }
    assert.deepEqual(seen, [], 'the short address never reaches the assets by rewrite');
    const page = await handleRequest(new Request('https://x.test/v3/reels'), env, fakeFetch([]));
    assert.equal(page.status, 200, '/v3/reels is served like every other v3 page');
    assert.deepEqual(seen, ['/v3/reels']);
    const other = [];
    await handleRequest(new Request('https://x.test/v3/library'), { ASSETS: { fetch: async (request) => { other.push(new URL(request.url).pathname); return new Response('ok', { status: 200 }); } } }, fakeFetch([]));
    assert.equal(other[0], '/v3/');
  });

  it('leaves every other path to the rest of the worker', async () => {
    assert.equal(await reelsRoute(new Request('https://x.test/api/lectures'), {}, fakeFetch([]), { channelId: CHANNEL }), null);
  });
});
