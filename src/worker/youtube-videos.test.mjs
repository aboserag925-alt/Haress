import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, parseYouTubeFeed } from './index.js';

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
