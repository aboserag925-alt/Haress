import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quranRadioRoute, handleRequest } from './index.js';

const BYTES = new Uint8Array(4096).map((_, i) => i % 251);
const STREAM = 'http://stream.radiojar.com/8s5u5tpdtwzuv';

function fakeFetch(calls, options = {}) {
  return async function (url, init) {
    calls.push({ url: String(url), redirect: init && init.redirect, method: init && init.method });
    if (options.fail) throw new Error('upstream down');
    if (options.status) return new Response('nope', { status: options.status });
    return new Response(BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
  };
}

describe('quranRadioRoute', () => {
  it('passes the Cairo stream through as audio/mpeg, uncached, from the same origin', async () => {
    const calls = [];
    const res = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio'), {}, fakeFetch(calls));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('content-security-policy'), /media-src 'self'/);
    assert.equal((await new Uint8Array(await res.arrayBuffer())).length, BYTES.length);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, STREAM);
    assert.equal(calls[0].redirect, 'follow');
  });

  it('answers HEAD with headers only and lets the upstream connection go', async () => {
    let cancelled = false;
    const fetchImpl = async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      status: 200, headers: { 'content-type': 'audio/mpeg' }
    });
    const res = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio', { method: 'HEAD' }), {}, fetchImpl);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    assert.equal(await res.text(), '');
    assert.equal(cancelled, true);
  });

  it('reports 502, uncached, when the station is unreachable or answers an error', async () => {
    const down = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio'), {}, fakeFetch([], { fail: true }));
    assert.equal(down.status, 502);
    assert.equal(down.headers.get('cache-control'), 'no-store');
    const broken = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio'), {}, fakeFetch([], { status: 503 }));
    assert.equal(broken.status, 502);
  });

  it('allows GET and HEAD only', async () => {
    const res = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio', { method: 'POST' }), {}, fakeFetch([]));
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET, HEAD');
  });

  it('leaves every other path to the rest of the router', async () => {
    assert.equal(await quranRadioRoute(new Request('https://horrass96.com/api/library'), {}, fakeFetch([])), null);
  });

  it('is wired into the worker request handler', async () => {
    const res = await handleRequest(new Request('https://horrass96.com/api/quran-radio'), {}, fakeFetch([]));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  });
});

describe('quranRadioRoute connect timeout', () => {
  it('gives up with 502 when the station never answers, and aborts the call', async () => {
    let aborted = false;
    const fetchImpl = (url, init) => new Promise((resolve, reject) => {
      const signal = init && init.signal;
      if (!signal) return reject(new Error('no signal'));
      signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
    });
    const res = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio'), {}, fetchImpl, { timeoutMs: 20 });
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(aborted, true);
  });

  it('keeps the stream open after the headers arrive: the timeout is cleared', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push(init); return new Response(BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } }); };
    const res = await quranRadioRoute(new Request('https://horrass96.com/api/quran-radio'), {}, fetchImpl, { timeoutMs: 20 });
    assert.equal(res.status, 200);
    assert.ok(calls[0].signal, 'the upstream call carries a signal');
    assert.equal(calls[0].signal.aborted, false);
    assert.equal((await new Uint8Array(await res.arrayBuffer())).length, BYTES.length);
  });
});
