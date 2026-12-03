// Build-time step (like prepare-pdf-books.py): downloads the curated OpenITI texts listed in
// content/openiti-books.json at their pinned commits, verifies sha256, and writes readable chunked
// JSON to app/v3/texts/. The generated folder is not committed. Usage:
//   node scripts/prepare-openiti-books.mjs            build everything
//   node scripts/prepare-openiti-books.mjs --pin      fill in missing sha256 values in the manifest
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOpenITI, chunkBlocks, buildToc } from './openiti-parse.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'content', 'openiti-books.json');
const outDir = join(root, 'app', 'v3', 'texts');
const pin = process.argv.includes('--pin');

async function download(entry) {
  const url = `https://raw.githubusercontent.com/OpenITI/${entry.repo}/${entry.commit}/${entry.path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${entry.id}: download failed ${res.status} ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const index = [];
for (const entry of manifest.entries) {
  const buf = await download(entry);
  const sum = createHash('sha256').update(buf).digest('hex');
  if (pin && !entry.sha256) entry.sha256 = sum;
  else if (entry.sha256 !== sum) throw new Error(`${entry.id}: sha256 mismatch (${sum})`);
  const { meta, blocks } = parseOpenITI(buf.toString('utf8'));
  const chunks = chunkBlocks(blocks);
  if (!chunks.length) throw new Error(`${entry.id}: no text parsed`);
  const dir = join(outDir, entry.id);
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < chunks.length; i++) await writeFile(join(dir, `${i + 1}.json`), JSON.stringify(chunks[i]));
  const info = {
    id: entry.id, title: entry.title_ar, author: entry.author_ar, died_ah: entry.died_ah, subject: entry.subject,
    edition: [meta.EdEDITOR && 'تحقيق: ' + meta.EdEDITOR, meta.EdPUBLISHER, meta.EdNUMBER].map((x) => (x && x.trim() === '-' ? '' : x)).filter(Boolean).join(' · '),
    source_uri: `https://github.com/OpenITI/${entry.repo}/blob/${entry.commit}/${entry.path}`,
    shamela_url: meta.LibURL || '', chunks: chunks.length, toc: buildToc(chunks)
  };
  await writeFile(join(dir, 'meta.json'), JSON.stringify(info));
  index.push({ id: info.id, title: info.title, author: info.author, died_ah: info.died_ah, subject: info.subject, chunks: info.chunks });
  console.log(`${entry.id}: ${chunks.length} chunks`);
}
await writeFile(join(outDir, 'index.json'), JSON.stringify({ source: manifest.source, terms: manifest.terms, copyright_position: manifest.copyright_position, books: index }));
if (pin) await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
