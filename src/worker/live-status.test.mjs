import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, parseLiveStatus, clearLiveDetailsCache } from './index.js';

describe('live status', () => {
  it('detects a live stream', () => {
    const html = '<link rel="canonical" href="https://www.youtube.com/watch?v=abcDEF12345">"isLiveNow":true';
    assert.deepEqual(parseLiveStatus(html), { state: 'live', videoId: 'abcDEF12345' });
  });
  it('offline when not live', () => {
    const html = '<link rel="canonical" href="https://www.youtube.com/watch?v=abcDEF12345">"isLiveNow":false';
    assert.deepEqual(parseLiveStatus(html), { state: 'offline' });
  });
  it('unknown on consent or empty pages', () => {
    assert.deepEqual(parseLiveStatus('<html>consent</html>'), { state: 'unknown' });
  });
  it('route returns unknown when YouTube fails, and rejects POST', async () => {
    const bad = async () => { throw new Error('x'); };
    const res = await handleRequest(new Request('https://x.test/api/live-status'), {}, bad);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).state, 'unknown');
    const post = await handleRequest(new Request('https://x.test/api/live-status', { method: 'POST' }), {}, bad);
    assert.equal(post.status, 405);
  });
});

describe('live status newer layout', () => { it('reads currentVideoEndpoint', () => {
  const html = '<link rel="canonical" href="undefined">"currentVideoEndpoint":{"commandMetadata":{"webCommandMetadata":{"url":"/watch?v=jYFxlHRRjcQ","webPageType":"WEB_PAGE_TYPE_WATCH"}}},"isLive":true';
  assert.deepEqual(parseLiveStatus(html), { state: 'live', videoId: 'jYFxlHRRjcQ' });
  assert.deepEqual(parseLiveStatus(html + '"isUpcoming":true'), { state: 'offline' });
  assert.deepEqual(parseLiveStatus(html + '"status":"LIVE_STREAM_OFFLINE"'), { state: 'offline' });
}); });

describe('live status details from the YouTube Data API', () => {
  const scrapeHtml = '<link rel="canonical" href="https://www.youtube.com/watch?v=EW-WnxXwQSI">"isLiveNow":true';
  function fakeFetch({ apiOk = true, apiJson, onApi } = {}) {
    const calls = { scrape: 0, api: 0 };
    const impl = async (url) => {
      if (String(url).includes('googleapis.com/youtube/v3/videos')) {
        calls.api += 1;
        if (onApi) onApi(url);
        if (!apiOk) return { ok: false, status: 403, json: async () => ({}) };
        return { ok: true, json: async () => apiJson };
      }
      calls.scrape += 1;
      return { ok: true, text: async () => scrapeHtml };
    };
    return { impl, calls };
  }
  const apiJson = {
    items: [{
      snippet: { title: 'درس في العقيدة' },
      liveStreamingDetails: { concurrentViewers: '1234', actualStartTime: '2026-12-02T17:00:00Z' }
    }]
  };

  it('adds the title and viewer count when the key is configured', async () => {
    clearLiveDetailsCache();
    const { impl, calls } = fakeFetch({ apiJson });
    const res = await handleRequest(new Request('https://x.test/api/live-status'), { YOUTUBE_API_KEY: 'k' }, impl);
    const body = await res.json();
    assert.equal(body.state, 'live');
    assert.equal(body.videoId, 'EW-WnxXwQSI');
    assert.equal(body.title, 'درس في العقيدة');
    assert.equal(body.viewers, 1234);
    assert.equal(body.startedAt, '2026-12-02T17:00:00Z');
    assert.equal(calls.api, 1);
  });

  it('serves a second poll from the cache instead of calling the API again', async () => {
    clearLiveDetailsCache();
    const { impl, calls } = fakeFetch({ apiJson });
    const env = { YOUTUBE_API_KEY: 'k' };
    await handleRequest(new Request('https://x.test/api/live-status'), env, impl);
    const second = await (await handleRequest(new Request('https://x.test/api/live-status'), env, impl)).json();
    assert.equal(second.title, 'درس في العقيدة');
    assert.equal(calls.api, 1);
  });

  it('keeps the scraped answer when the API call fails', async () => {
    clearLiveDetailsCache();
    const { impl } = fakeFetch({ apiOk: false });
    const body = await (await handleRequest(new Request('https://x.test/api/live-status'), { YOUTUBE_API_KEY: 'k' }, impl)).json();
    assert.equal(body.state, 'live');
    assert.equal(body.videoId, 'EW-WnxXwQSI');
    assert.equal(body.title, undefined);
  });

  it('never calls the API when no key is set', async () => {
    clearLiveDetailsCache();
    const { impl, calls } = fakeFetch({ apiJson });
    const body = await (await handleRequest(new Request('https://x.test/api/live-status'), {}, impl)).json();
    assert.equal(body.state, 'live');
    assert.equal(calls.api, 0);
  });
});
