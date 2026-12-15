import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { audioStreamRoute, audioContentType, handleRequest } from './index.js';

const BYTES = new Uint8Array(4096).map((_, i) => i % 251);
function fakeFetch(calls) {
  return async function (url, init) {
    calls.push({ url: String(url), range: init && init.headers ? init.headers.get('range') : null });
    if (!/\.(mp3|m4a)$/.test(String(url))) return new Response('nf', { status: 404 });
    const range = init && init.headers ? init.headers.get('range') : null;
    if (range === 'bytes=0-') {
      return new Response(BYTES, { status: 206, headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename=x.mp3',
        'content-length': String(BYTES.length),
        'content-range': 'bytes 0-' + (BYTES.length - 1) + '/' + BYTES.length,
        'accept-ranges': 'bytes'
      } });
    }
    return new Response(BYTES, { status: 200, headers: { 'content-length': String(BYTES.length) } });
  };
}

describe('audioStreamRoute', () => {
  it('streams a release file as audio/mpeg with range support and no attachment disposition', async () => {
    const calls = [];
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-008.mp3', { headers: { Range: 'bytes=0-' } }), {}, fakeFetch(calls));
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-type'), 'audio/mpeg');
    assert.equal(r.headers.get('accept-ranges'), 'bytes');
    assert.equal(r.headers.get('content-range'), 'bytes 0-4095/4096');
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(r.headers.get('content-disposition'), null);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/github\.com\/aboserag925-alt\/haress-audio\/releases\/download\/majalis\/majlis-008\.mp3$/);
    assert.equal(calls[0].range, 'bytes=0-');
  });

  it('types an .m4a as audio/mp4, so the browser does not pick the MP3 demuxer', async () => {
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-066.m4a', { headers: { Range: 'bytes=0-' } }), {}, fakeFetch([]));
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-type'), 'audio/mp4');
    assert.equal(audioContentType('estraha-18799.m4a'), 'audio/mp4');
    assert.equal(audioContentType('majlis-105.mp3'), 'audio/mpeg');
  });

  it('turns a suffix range into an explicit one, because the release CDN refuses bytes=-N', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const method = (init && init.method) || 'GET';
      const range = init && init.headers ? init.headers.get('range') : null;
      calls.push({ url: String(url), method, range });
      if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(BYTES.length) } });
      const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''));
      const body = BYTES.slice(Number(m[1]), Number(m[2]) + 1);
      return new Response(body, { status: 206, headers: {
        'content-length': String(body.length),
        'content-range': 'bytes ' + m[1] + '-' + m[2] + '/' + BYTES.length
      } });
    };
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-066.m4a', { headers: { Range: 'bytes=-1000' } }), {}, fetchImpl);
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-type'), 'audio/mp4');
    assert.equal(calls[0].method, 'HEAD');
    assert.equal(calls[1].range, 'bytes=3096-4095');
    assert.equal(r.headers.get('content-range'), 'bytes 3096-4095/4096');
  });

  it('asks for the whole file when the asset length cannot be read', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const method = (init && init.method) || 'GET';
      calls.push({ method, range: init && init.headers ? init.headers.get('range') : null });
      if (method === 'HEAD') return new Response(null, { status: 500 });
      return new Response(BYTES, { status: 200, headers: { 'content-length': String(BYTES.length) } });
    };
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-066.m4a', { headers: { Range: 'bytes=-1000' } }), {}, fetchImpl);
    assert.equal(r.status, 200);
    assert.equal(calls[1].range, null);
  });

  it('passes a plain GET through as 200 audio/mpeg', async () => {
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-212.mp3'), {}, fakeFetch([]));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'audio/mpeg');
    assert.equal(r.headers.get('content-length'), '4096');
  });

  it('answers HEAD with headers only', async () => {
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-105.mp3', { method: 'HEAD' }), {}, fakeFetch([]));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'audio/mpeg');
    assert.equal(r.body, null);
  });

  it('ignores anything that is not a release file name', async () => {
    for (const path of ['/audio/', '/audio/majlis-8.mp3', '/audio/../secret.mp3', '/audio/majlis-008.mp3?x=1', '/audio/other.mp3', '/v3/audio/majlis-008.mp3']) {
      const r = await audioStreamRoute(new Request('https://site.example' + path), {}, fakeFetch([]));
      if (path === '/audio/majlis-008.mp3?x=1') { assert.ok(r && r.status === 200); continue; }
      assert.equal(r, null, path);
    }
  });

  it('rejects methods other than GET and HEAD', async () => {
    const r = await audioStreamRoute(new Request('https://site.example/audio/majlis-008.mp3', { method: 'POST' }), {}, fakeFetch([]));
    assert.equal(r.status, 405);
  });

  it('reports an upstream failure as 502 and a missing file as 404', async () => {
    const boom = async () => { throw new Error('offline'); };
    assert.equal((await audioStreamRoute(new Request('https://site.example/audio/majlis-008.mp3'), {}, boom)).status, 502);
    const missing = async () => new Response(null, { status: 404 });
    assert.equal((await audioStreamRoute(new Request('https://site.example/audio/majlis-008.mp3'), {}, missing)).status, 404);
  });

  it('is reachable through handleRequest before static assets', async () => {
    const r = await handleRequest(new Request('https://site.example/audio/majlis-008.mp3', { headers: { Range: 'bytes=0-' } }), { ASSETS: { async fetch() { return new Response('static'); } } }, fakeFetch([]));
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  });
});
