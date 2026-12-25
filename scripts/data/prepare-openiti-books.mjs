// Build-time step (like prepare-pdf-books.py): downloads the curated OpenITI texts listed in
// content/openiti-books.json at their pinned commits, verifies sha256, and writes readable chunked
// JSON to app/v3/texts/. The generated folder is not committed. Usage:
//   node scripts/prepare-openiti-books.mjs            build everything
//   node scripts/prepare-openiti-books.mjs --pin      fill in missing sha256 values in the manifest
// A book that cannot be downloaded or parsed is skipped and named in the summary, so one bad pin
// never takes the whole shelf down.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOpenITI, chunkBlocks, buildToc } from './openiti-parse.mjs';
import { createIndexBuilder, pageMapOf } from '../../src/worker/book-search.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const manifestPath = join(root, 'content', 'openiti-books.json');
const outDir = join(root, 'app', 'v3', 'texts');
const pin = process.argv.includes('--pin');
const CHUNK_CHARS = 200000;
const ARABIC = /[\u0621-\u064A]/g;

async function download(entry) {
  const url = `https://raw.githubusercontent.com/OpenITI/${entry.repo}/${entry.commit}/${entry.path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Reject a text that parsed into something that is not Arabic prose (an error page, an empty stub).
function sanity(blocks) {
  const text = blocks.filter((b) => b[0] === 2).map((b) => b[1]).join(' ').slice(0, 20000);
  const arabic = (text.match(ARABIC) || []).length;
  if (blocks.length < 50) throw new Error(`only ${blocks.length} blocks`);
  if (arabic < 2000) throw new Error(`only ${arabic} Arabic letters in the opening text`);
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const index = [];
const failed = [];
const searchIndex = createIndexBuilder();
const searchPagesDir = join(outDir, 'search', 'pages');
let indexedBooks = 0;
let bytes = 0;
for (const entry of manifest.entries) {
  try {
    const buf = await download(entry);
    const sum = createHash('sha256').update(buf).digest('hex');
    if (pin && !entry.sha256) entry.sha256 = sum;
    else if (entry.sha256 !== sum) throw new Error(`sha256 mismatch (got ${sum})`);
    const { meta, blocks } = parseOpenITI(buf.toString('utf8'));
    sanity(blocks);
    const chunks = chunkBlocks(blocks, CHUNK_CHARS);
    if (!chunks.length) throw new Error('no text parsed');
    const dir = join(outDir, entry.id);
    await mkdir(dir, { recursive: true });
    let written = 0;
    for (let i = 0; i < chunks.length; i++) {
      const body = JSON.stringify(chunks[i]);
      written += Buffer.byteLength(body);
      await writeFile(join(dir, `${i + 1}.json`), body);
    }
    const info = {
      id: entry.id, title: entry.title_ar, author: entry.author_ar, died_ah: entry.died_ah,
      subject: entry.subject, section: entry.section || 'salaf',
      edition: [meta.EdEDITOR && 'تحقيق: ' + meta.EdEDITOR, meta.EdPUBLISHER, meta.EdNUMBER]
        .map((x) => String(x || '').replace(/^[\s:،]+/, '').trim())
        .filter((x) => x && x !== '-')
        .join(' · '),
      official_url: entry.official_url || '',
      source_uri: `https://github.com/OpenITI/${entry.repo}/blob/${entry.commit}/${entry.path}`,
      shamela_url: meta.LibURL || '', chunks: chunks.length, toc: buildToc(chunks)
    };
    await writeFile(join(dir, 'meta.json'), JSON.stringify(info));
    /* فهرس البحث داخل النصوص: كل كتاب يُضاف بمداه في فهرس المكتبة، وجدول مقاطعه يُكتب
       ملفًا صغيرًا يُقرأ عند البحث فقط. النصّ نفسه لا يُنسخ هنا: يُقرأ من أجزاء القارئ. */
    if (String(info.section || 'salaf') !== 'shia') {
      const added = searchIndex.addBook({
        id: info.id, title: info.title, author: info.author, section: info.section
      }, chunks);
      if (added) {
        /* خريطة الصفحات: رابط /book/<slug>/<page> يعرف جزأه من هنا بدل مسح الكتاب. */
        await mkdir(searchPagesDir, { recursive: true });
        await writeFile(join(searchPagesDir, info.id + '.json'), JSON.stringify(pageMapOf(chunks)));
        indexedBooks += 1;
      }
    }
    index.push({
      id: info.id, title: info.title, author: info.author, died_ah: info.died_ah,
      subject: info.subject, section: info.section, chunks: info.chunks,
      ...(info.official_url ? { official_url: info.official_url } : {})
    });
    bytes += written;
    console.log(`${entry.id}: ${chunks.length} chunks, ${(written / 1048576).toFixed(1)} MB`);
  } catch (err) {
    failed.push(`${entry.id}: ${err.message}`);
    console.log(`SKIPPED ${entry.id}: ${err.message}`);
  }
}
const sections = (manifest.sections || []).filter((s) => index.some((b) => b.section === s.id));
/* فهرس البحث داخل الكتب: بيان صغير + شظايا كلمة ← كتل. يُطبع حجمه في سجل البناء،
   والواجهة تعرف من البيان عدد الكتب التي يشملها البحث النصّي. */
const built = searchIndex.finish();
if (indexedBooks) {
  const searchDir = join(outDir, 'search');
  await mkdir(join(searchDir, 'tokens'), { recursive: true });
  await writeFile(join(searchDir, 'index.json'), JSON.stringify(built.manifest));
  let shardBytes = 0;
  let largestShard = 0;
  for (const shard of built.shardFiles) {
    const body = JSON.stringify(shard.tokens);
    const size = Buffer.byteLength(body);
    shardBytes += size;
    if (size > largestShard) largestShard = size;
    await writeFile(join(searchDir, 'tokens', shard.name), body);
  }
  console.log(`book search index: ${built.manifest.total_books} books, ${built.manifest.total_segments} segments, ` +
    `${(shardBytes / 1048576).toFixed(1)} MB in ${built.shardFiles.length} shards (largest ${Math.round(largestShard / 1024)} KB)`);
}
await writeFile(join(outDir, 'index.json'), JSON.stringify({
  source: manifest.source, terms: manifest.terms, copyright_position: manifest.copyright_position,
  sections, books: index
}));
if (pin) await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\n${index.length}/${manifest.entries.length} books built, ${(bytes / 1048576).toFixed(1)} MB total`);
if (failed.length) console.log('not built:\n  ' + failed.join('\n  '));
