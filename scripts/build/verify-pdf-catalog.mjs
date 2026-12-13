import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function verifyPdfCatalog(appRoot) {
  const books = JSON.parse(await readFile(join(appRoot, 'books.json'), 'utf8'));
  if (!Array.isArray(books) || !books.length) throw Error('empty PDF catalog');
  const seen = new Set();
  for (const book of books) {
    if (!Array.isArray(book.parts) || !book.parts.length) throw Error('book has no parts: ' + book.id);
    let end = 0;
    for (const part of book.parts) {
      const filename = /^\/books\/([a-zA-Z0-9_-]+\.pdf)$/.exec(part.file || '')?.[1];
      if (!filename || seen.has(filename)) throw Error('invalid or duplicate PDF path: ' + part.file);
      if (!Number.isInteger(part.end) || part.start !== end + 1 || part.end < part.start) {
        throw Error('non-contiguous pages: ' + filename);
      }
      end = part.end;
      seen.add(filename);
      const bytes = await readFile(join(appRoot, 'books', filename));
      if (bytes.length >= 20 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-' ||
          bytes.length !== part.bytes || createHash('sha256').update(bytes).digest('hex') !== part.sha256) {
        throw Error('PDF bytes/hash do not match the catalog: ' + filename);
      }
    }
    if (end !== book.pages) throw Error('PDF total does not match the catalog: ' + book.id);
  }
  const pdfs = (await readdir(join(appRoot, 'books'))).filter(file => file.endsWith('.pdf'));
  if (pdfs.length !== seen.size || pdfs.some(file => !seen.has(file))) throw Error('unlisted PDF file');
  return seen.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const count = await verifyPdfCatalog(resolve(process.argv[2] || 'app'));
  console.log(`Verified sizes, SHA-256 and page ranges for ${count} PDF parts.`);
}
