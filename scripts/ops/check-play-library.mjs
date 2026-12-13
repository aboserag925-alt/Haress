import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const json = async file => JSON.parse(await readFile(file, 'utf8'));
const readerFilenames = ['shia-library.json', 'archive-audio.json'];
const projection = {
  'shia-library.json': index => index.items.map(x => [x.id, x.source]),
  'archive-audio.json': index => index.items.map(x => [x.collection, x.file, x.release, x.title]),
};

export function checkTextIndex(manifest, index) {
  const expected = manifest.entries.map(x => [x.id, x.section || 'salaf']).sort();
  assert.ok(expected.length > 0, 'empty source text manifest');
  assert.deepEqual(index.books.map(x => [x.id, x.section]).sort(), expected,
    'reader text catalog is incomplete or a book moved out of its section');
  assert.ok(index.books.every(x => /^[a-z0-9-]+$/.test(x.id) && Number.isSafeInteger(x.chunks) && x.chunks > 0),
    'reader text catalog contains a book without text');
}

export async function checkBuiltLibrary(distRoot, repoRoot) {
  const dir = join(distRoot, 'v3');
  const index = await json(join(dir, 'texts', 'index.json'));
  checkTextIndex(await json(join(repoRoot, 'content', 'openiti-books.json')), index);
  for (const book of index.books) {
    const bookDir = join(dir, 'texts', book.id);
    const meta = await json(join(bookDir, 'meta.json'));
    assert.equal(meta.id, book.id, 'reader text metadata ID mismatch');
    assert.equal(meta.chunks, book.chunks, 'reader text metadata chunk count mismatch');
    for (let chunk = 1; chunk <= book.chunks; chunk++) {
      if (!(await stat(join(bookDir, `${chunk}.json`))).size) throw Error('empty reader text: ' + book.id + '/' + chunk);
    }
  }
  for (const filename of readerFilenames) {
    assert.deepEqual(await json(join(dir, filename)), await json(join(repoRoot, 'app', 'v3', filename)));
  }
  return index.books.length;
}

export async function checkPublishedLibrary({ root, get, readerBase = 'https://play.horrass96.com' }) {
  const res = async (path, init = {}) => {
    const response = await get(new URL(path, readerBase), init);
    if (!response.ok) throw Error(`${path}: HTTP ${response.status}`);
    return response;
  };
  // Run in parallel so an older deployment still reports each concrete gap.
  const checks = [
    (async () => {
      const html = await (await res('/v3/library')).text();
      for (const marker of ['id="documentRetry"', 'id="unifiedSearch"', 'id="shiaBooksSection"']) {
        if (!html.includes(marker)) throw Error('reader library UI missing ' + marker);
      }
    })(),
    (async () => {
      const docs = await (await res('/api/telegram-documents?pages=2')).json();
      if (docs.ok !== true || !Array.isArray(docs.items) || !docs.items.length) {
        throw Error('reader documents feed returned no documents');
      }
    })(),
    ...readerFilenames.map(async filename => {
      const expected = projection[filename](await json(join(root, 'app', 'v3', filename)));
      const actual = projection[filename](await (await res('/v3/' + filename)).json());
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw Error(`${filename}: different from checked-out release (live ${actual.length}, expected ${expected.length})`);
      }
    }),
    (async () => checkTextIndex(await json(join(root, 'content', 'openiti-books.json')),
      await (await res('/v3/texts/index.json')).json()))(),
    (async () => {
      const archive = await json(join(root, 'app', 'v3', 'archive-audio.json'));
      const file = archive.items.find(x => x.release !== false && /^[a-zA-Z0-9_-]+-faststart\.m4a$/.test(x.file || ''))?.file;
      if (!file) throw Error('release has no fast-start audio sample');
      const response = await res('/audio/' + file, { headers: { Range: 'bytes=0-31' } });
      const audioType = response.headers.get('Content-Type') || '';
      await response.body?.cancel();
      if (response.status !== 206 || !audioType.startsWith('audio/')) throw Error('reader audio sample does not support ranges');
    })(),
    (async () => {
      const books = await (await res('/books.json')).json();
      assert.ok(Array.isArray(books) && books.length, 'reader PDF catalog is empty');
      const part = books.find(book => book.id === 'columbia_aco003751')?.parts?.[0];
      assert.match(part?.file || '', /^\/books\/[a-zA-Z0-9_-]+\.pdf$/);
      const response = await res(part.file, { headers: { Range: 'bytes=0-4' } });
      if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes 0-4/${part.bytes}` ||
          await response.text() !== '%PDF-') throw Error('reader PDF range/size does not match the deployed catalog');
    })(),
  ];
  return (await Promise.allSettled(checks)).filter(x => x.status === 'rejected').map(x => x.reason.message);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.cwd();
  if (process.argv[2] === '--build') {
    const count = await checkBuiltLibrary(resolve(process.argv[3] || 'dist'), root);
    console.log(`Play reader assets: checked ${count} text books and catalog parity.`);
  } else {
    const failures = await checkPublishedLibrary({
      root, get: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }),
    });
    if (failures.length) {
      failures.forEach(reason => console.error('FAIL library:', reason));
      process.exitCode = 1;
    } else console.log('PASS: published reader library matches release checks.');
  }
}
