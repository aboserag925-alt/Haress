import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyPdfCatalog } from './verify-pdf-catalog.mjs';

async function fixture(t, change = x => x) {
  const dir = await mkdtemp(join(tmpdir(), 'pdf-catalog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'books'));
  const file = Buffer.from('%PDF-1.7\nfixture\n');
  await writeFile(join(dir, 'books', 'part.pdf'), file);
  const part = { file: '/books/part.pdf', start: 1, end: 1, bytes: file.length,
    sha256: createHash('sha256').update(file).digest('hex') };
  await writeFile(join(dir, 'books.json'), JSON.stringify([{ id: 'book', pages: 1, parts: [change(part)] }]));
  return dir;
}

test('PDF catalog verifies the exact assets staged for deployment', async t => {
  assert.equal(await verifyPdfCatalog(await fixture(t)), 1);
});

test('a stale catalog cannot pass if PDF bytes or hash differ', async t => {
  for (const old of [p => ({ ...p, bytes: p.bytes - 1 }), p => ({ ...p, sha256: '0'.repeat(64) })]) {
    await assert.rejects(verifyPdfCatalog(await fixture(t, old)), /do not match/);
  }
});

test('a page gap or an unlisted file fails the build', async t => {
  await assert.rejects(verifyPdfCatalog(await fixture(t, p => ({ ...p, start: 2 }))), /non-contiguous/);
  const dir = await fixture(t);
  await writeFile(join(dir, 'books', 'unexpected.pdf'), '%PDF-1.7');
  await assert.rejects(verifyPdfCatalog(dir), /unlisted/);
});
