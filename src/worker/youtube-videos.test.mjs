import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, parseYouTubeFeed, parseYouTubeApiItems } from './index.js';

const feed = '<feed><entry><yt:videoId>jYFxlHRRjcQ</yt:videoId><title>مجلس &amp; شرح 69</title><published>2026-11-29T07:33:24+00:00</published></entry>'
  + '<entry><yt:videoId>bad</yt:videoId><title>x</title></entry>'
  + '<entry><yt:videoId>abcdefghijk</yt:videoId><title>درس</title><published>2026-11-28T00:00:00+00:00</published></entry></feed>';

describe('youtube videos feed', () => {
  it('parses valid entries only and builds watch links', () => {
    const items = parseYouTubeFeed(feed);
    assert.deepEqual(items.map((i) => i.id), ['jYFxlHRRjcQ', 'abcdefghijk']);
    assert.equal(items[0].title, 'مجلس & شرح 69');
    assert.equal(items[0].url, 'https://www.youtube.com/watch?v=jYFxlHRRjcQ');
  });
  it('route returns the list, empty on failure, and rejects POST', async () => {
    const good = async () => new Response(feed, { status: 200 });
    const ok = await (await handleRequest(new Request('https://x.test/api/youtube-videos'), {}, good)).json();
    assert.equal(ok.ok, true);
    assert.equal(ok.items.length, 2);
    const bad = async () => { throw new Error('x'); };
    const res = await handleRequest(new Request('https://x.test/api/youtube-videos'), {}, bad);
    assert.deepEqual((await res.json()).items, []);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    const post = await handleRequest(new Request('https://x.test/api/youtube-videos', { method: 'POST' }), {}, bad);
    assert.equal(post.status, 405);
  });
});

describe('youtube Data API key support', () => {
  const api = { nextPageToken: 'CDIQAA', items: [
    { snippet: { title: 'مجلس 70', publishedAt: '2026-11-30T00:00:00Z', resourceId: { videoId: 'jYFxlHRRjcQ' } } },
    { snippet: { title: 'Private video', resourceId: { videoId: 'abcdefghijk' } } },
    { snippet: { title: 'x', resourceId: { videoId: 'bad' } } } ] };
  it('parses API rows and drops private or bad ones', () => {
    assert.deepEqual(parseYouTubeApiItems(api).map((i) => i.id), ['jYFxlHRRjcQ']);
    assert.deepEqual(parseYouTubeApiItems(null), []);
  });
  it('uses the API only when the env key is set, and never returns the key', async () => {
    const urls = [];
    const f = async (u) => { urls.push(String(u)); return String(u).includes('googleapis') ? new Response(JSON.stringify(api), { status: 200 }) : new Response(feed, { status: 200 }); };
    const env = { YOUTUBE_API_KEY: 'TESTKEY123' };
    const res = await handleRequest(new Request('https://x.test/api/youtube-videos?page=CDIQAA'), env, f);
    const text = await res.text();
    assert.equal(JSON.parse(text).source, 'api');
    assert.equal(JSON.parse(text).nextPageToken, 'CDIQAA');
    assert.ok(!text.includes('TESTKEY123'));
    assert.ok(urls[0].includes('playlistId=UUV5OsYvO1DU44VcmhYSIe7w') && urls[0].includes('pageToken=CDIQAA'));
    urls.length = 0;
    await handleRequest(new Request('https://x.test/api/youtube-videos'), {}, f);
    assert.ok(urls.every((u) => !u.includes('googleapis')));
  });
  it('falls back to the feed when the API fails', async () => {
    const f = async (u) => String(u).includes('googleapis') ? new Response('{}', { status: 403 }) : new Response(feed, { status: 200 });
    const out = await (await handleRequest(new Request('https://x.test/api/youtube-videos'), { YOUTUBE_API_KEY: 'k' }, f)).json();
    assert.equal(out.items.length, 2);
    assert.notEqual(out.source, 'api');
  });
});
