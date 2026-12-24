import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bookPdfRoute, parseByteRange, handleRequest } from './index.js';

// Static assets answer a Range request for a PDF with the whole file, like production does.
const BYTES = new Uint8Array(100000).map((_, i) => i % 251);
function env(chunk = 7000, withLength = true) {
  return { ASSETS: { async fetch(req) {
    if (new URL(req.url).pathname !== '/books/a-part-1.pdf') return new Response('nf', { status: 404 });
    let off = 0;
    const body = new ReadableStream({ pull(c) { if (off >= BYTES.length) return c.close(); c.enqueue(BYTES.slice(off, off + chunk)); off += chunk; } });
    return new Response(body, { status: 200, headers: withLength ? { 'content-type': 'application/pdf', 'content-length': String(BYTES.length) } : { 'content-type': 'application/pdf' } });
  } } };
}
const get = (path, headers = {}, method = 'GET') => bookPdfRoute(new Request('https://site.example' + path, { method, headers }), env());
const bytesOf = async r => new Uint8Array(await r.arrayBuffer());

describe('parseByteRange', () => {
  it('parses start-end, open-ended and suffix ranges', () => {
    assert.deepEqual(parseByteRange('bytes=0-99', 1000), { start: 0, end: 99 });
    assert.deepEqual(parseByteRange('bytes=900-', 1000), { start: 900, end: 999 });
    assert.deepEqual(parseByteRange('bytes=-100', 1000), { start: 900, end: 999 });
    assert.deepEqual(parseByteRange('bytes=900-5000', 1000), { start: 900, end: 999 });
  });
  it('flags unsatisfiable ranges and ignores malformed or multi-range headers', () => {
    assert.deepEqual(parseByteRange('bytes=1000-1100', 1000), { unsatisfiable: true });
    assert.deepEqual(parseByteRange('bytes=50-10', 1000), { unsatisfiable: true });
    assert.equal(parseByteRange('bytes=0-1,5-9', 1000), null);
    assert.equal(parseByteRange('items=0-9', 1000), null);
    assert.equal(parseByteRange('bytes=-', 1000), null);
    assert.equal(parseByteRange('bytes=0-9', NaN), null);
  });
});

describe('bookPdfRoute', () => {
  it('answers a range with 206, the exact bytes and Content-Range', async () => {
    const r = await get('/books/a-part-1.pdf', { Range: 'bytes=7500-21999' });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), 'bytes 7500-21999/100000');
    assert.equal(r.headers.get('content-length'), '14500');
    assert.equal(r.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(await bytesOf(r), BYTES.slice(7500, 22000));
  });
  it('serves the tail and suffix ranges pdf.js asks for first', async () => {
    const tail = await get('/books/a-part-1.pdf', { Range: 'bytes=99000-' });
    assert.deepEqual(await bytesOf(tail), BYTES.slice(99000));
    const suffix = await get('/books/a-part-1.pdf', { Range: 'bytes=-1234' });
    assert.equal(suffix.headers.get('content-range'), 'bytes 98766-99999/100000');
    assert.deepEqual(await bytesOf(suffix), BYTES.slice(98766));
  });
  it('returns the whole file with Accept-Ranges when no Range is sent', async () => {
    const r = await get('/books/a-part-1.pdf');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('accept-ranges'), 'bytes');
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.ok(r.headers.get('content-security-policy'));
    assert.equal((await bytesOf(r)).length, 100000);
  });
  it('answers 416 with the file size for a range past the end', async () => {
    const r = await get('/books/a-part-1.pdf', { Range: 'bytes=100000-100010' });
    assert.equal(r.status, 416);
    assert.equal(r.headers.get('content-range'), 'bytes */100000');
  });
  it('answers HEAD without a body and keeps the size', async () => {
    const r = await get('/books/a-part-1.pdf', {}, 'HEAD');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-length'), '100000');
    assert.equal((await bytesOf(r)).length, 0);
  });
  it('leaves other paths, missing files and non-GET methods alone', async () => {
    assert.equal(await get('/books.json', { Range: 'bytes=0-9' }), null);
    assert.equal(await get('/books/../secret.pdf'), null);
    assert.equal(await get('/books/missing.pdf'), null);
    assert.equal(await get('/books/a-part-1.pdf', {}, 'POST'), null);
  });
  it('is used by handleRequest for book PDFs', async () => {
    const r = await handleRequest(new Request('https://site.example/books/a-part-1.pdf', { headers: { Range: 'bytes=0-9' } }), env());
    assert.equal(r.status, 206);
    assert.equal((await bytesOf(r)).length, 10);
  });
});

describe('bookPdfRoute when the asset response has no Content-Length (production)', () => {
  const noLen = (headers = {}, method = 'GET') =>
    bookPdfRoute(new Request('https://site.example/books/a-part-1.pdf', { method, headers }), env(7000, false));
  it('still answers a range with 206 and the exact bytes', async () => {
    const r = await noLen({ Range: 'bytes=7500-21999' });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), 'bytes 7500-21999/100000');
    assert.equal(r.headers.get('content-length'), '14500');
    assert.deepEqual(await bytesOf(r), BYTES.slice(7500, 22000));
  });
  it('serves suffix ranges, 416 for bad ranges and the whole file without a range', async () => {
    const suffix = await noLen({ Range: 'bytes=-1234' });
    assert.equal(suffix.status, 206);
    assert.deepEqual(await bytesOf(suffix), BYTES.slice(98766));
    assert.equal((await noLen({ Range: 'bytes=200000-300000' })).status, 416);
    const full = await noLen();
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-length'), '100000');
    assert.deepEqual(await bytesOf(full), BYTES);
  });
  it('answers HEAD with the size and no body', async () => {
    const r = await noLen({}, 'HEAD');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-length'), '100000');
    assert.equal((await r.arrayBuffer()).byteLength, 0);
  });
});

describe('bookPdfRoute when the asset has no Content-Length and keeps streaming', () => {
  const big = (chunks, chunkSize = 65536) => ({ ASSETS: { async fetch(req) {
    if (new URL(req.url).pathname !== '/books/a-part-1.pdf') return new Response('nf', { status: 404 });
    let left = chunks;
    const body = new ReadableStream({ pull(c) { if (left <= 0) return c.close(); left -= 1; c.enqueue(new Uint8Array(chunkSize)); } });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/pdf' } });
  } } });
  it('stops at the cap instead of reading an unbounded body into memory', async () => {
    const r = await bookPdfRoute(new Request('https://site.example/books/a-part-1.pdf'), big(100), { maxBufferBytes: 200000 });
    assert.equal(r.status, 500);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const body = await r.json();
    assert.match(body.error, /تعذّر/);
  });
  it('still serves a body that fits under the cap', async () => {
    const r = await bookPdfRoute(new Request('https://site.example/books/a-part-1.pdf'), big(2, 1000), { maxBufferBytes: 200000 });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-length'), '2000');
  });
});
