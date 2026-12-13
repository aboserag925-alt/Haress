import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checkPublishedLibrary, checkTextIndex } from './check-play-library.mjs';

const root = new URL('../..', import.meta.url).pathname;
const json = async name => JSON.parse(await readFile(new URL('../../' + name, import.meta.url)));
const entries = (await json('content/openiti-books.json')).entries;
const text = { books: entries.map(({ id, section }) => ({ id, section: section || 'salaf', chunks: 1 })) };
const shia = await json('app/v3/shia-library.json');
const audio = await json('app/v3/archive-audio.json');
const pdf = '/books/columbia_aco003751-part-1.pdf';
const payload = {
  '/v3/library': '<section id="unifiedSearch"></section><button id="documentRetry"></button><section id="shiaBooksSection"></section>',
  '/api/telegram-documents': { ok: true, items: [{ id: 'fixture' }] },
  '/v3/shia-library.json': shia,
  '/v3/archive-audio.json': audio,
  '/v3/texts/index.json': text,
  '/books.json': [{ id: 'columbia_aco003751', parts: [{ file: pdf, bytes: 123 }] }],
};
const fake = (overrides = {}, bytes = 123) => async (url, opts) => {
  if (url.pathname in overrides) return overrides[url.pathname];
  if (url.pathname === pdf) {
    assert.equal(opts.headers.Range, 'bytes=0-4');
    return new Response('%PDF-', { status: 206, headers: { 'Content-Range': `bytes 0-4/${bytes}` } });
  }
  if (/^\/audio\/.+-faststart\.m4a$/.test(url.pathname)) return new Response('fixture', { status: 206, headers: { 'Content-Type': 'audio/mp4' } });
  const item = payload[url.pathname];
  return typeof item === 'string' ? new Response(item) : Response.json(item);
};

test('current reader assets, documents, catalog and PDF range pass the release checks', async () => {
  assert.deepEqual(await checkPublishedLibrary({root,get:fake()}), []);
});
test('older reader assets report the documents 404, outdated archive, and PDF metadata together', async () => {
  const errors = await checkPublishedLibrary({root,get:fake({
    '/api/telegram-documents': new Response(null,{status:404}),
    '/v3/archive-audio.json': Response.json({items:audio.items.slice(0, 191)}),
  }, 321)});
  assert.equal(errors.length, 3);
  assert.match(errors[0], /HTTP 404/);
  assert.match(errors[1], /archive-audio/);
  assert.match(errors[2], /PDF range/);
});
test('text shelf rejects an incomplete or mixed release catalog', () => {
  assert.throws(() => checkTextIndex({entries}, { books: text.books.slice(0, 35) }), /incomplete/);
  assert.throws(() => checkTextIndex({entries}, { books: text.books.map(b => b.section === 'shia' ? {...b, section: 'hadith'} : b) }), /incomplete/);
});
