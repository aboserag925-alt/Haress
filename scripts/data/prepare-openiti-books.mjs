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
import { buildBookIndex } from './book-search-index.mjs';
import { buildInvertedIndex, shardTokens, sizeReport } from './book-inverted-index.mjs';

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
const searchFiles = [];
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
    /* فهرس البحث داخل النص: مقاطع ثابتة (٧٠٠ حرف) مع الجزء والصفحة.
       القياس على النصوص الحقيقية (Dec 12, 2026): حجم الفهرس ≈ ١.١× حجم النص نفسه
       (٣ كتب كبرى = ٤٤٠ ألف مقطع ≈ ١٥٥ ميجابايت)، وأكبر كتاب وحده (بحار الأنوار) ≈ ١٠٠ ميجابايت —
       أي فوق حد Cloudflare البالغ ٢٥ ميجابايت للملف الواحد. لذلك الكتابة مقصورة على تشغيل
       صريح (BOOK_SEARCH_INDEX=1) حتى يُختار تصميم أصغر (تقسيم إضافي أو فهرس معكوس أو بحث في العامل). */
    if (process.env.BOOK_SEARCH_INDEX === '1') {
      /* الفهرس المعكوس: كلمة → أرقام كتل، والشظايا تحت ٢٠ ميجابايت، ونص كل كتلة في ملف
         صغير يُطلب عند البحث فقط. index.json يبقى صغيرًا (حدود الكتل + بداية كل شظية). */
      const segments = buildBookIndex({ id: info.id, title: info.title, author: info.author }, chunks).segments;
      const inverted = buildInvertedIndex(segments);
      const shards = shardTokens(inverted);
      await mkdir(join(dir, 'tokens'), { recursive: true });
      await mkdir(join(dir, 'blocks'), { recursive: true });
      for (const shard of shards) await writeFile(join(dir, 'tokens', shard.name), JSON.stringify(shard.tokens));
      for (let b = 0; b < inverted.blocks.length; b += 1) {
        const [start, end] = inverted.blocks[b];
        const rows = [];
        for (let i = start; i < end; i += 1) {
          const row = inverted.segments[i];
          rows.push([row[0], row[1], row[2], row[3], segments[i].t]);
        }
        await writeFile(join(dir, 'blocks', b + '.json'), JSON.stringify(rows));
      }
      await writeFile(join(dir, 'index.json'), JSON.stringify({
        block_size: inverted.block_size,
        blocks: inverted.blocks,
        shards: shards.map((shard) => ({ name: shard.name, from: Object.keys(shard.tokens).sort()[0] || '' }))
      }));
      const report = sizeReport(inverted);
      searchFiles.push({ id: info.id, segments: segments.length, blocks: report.blocks, tokens: report.tokens, index_bytes: report.index_bytes, shards: report.shards, largest_shard_bytes: report.largest_shard_bytes });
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
/* بيان فهارس البحث: عدد المقاطع وحجم كل كتاب، ومجموع المكتبة — يُطبع في سجل البناء
   ويُكتب ملفًا صغيرًا تقرأه الصفحة لتعرف أي كتاب له فهرس قبل أن تطلبه. */
const searchTotals = searchFiles.reduce((acc, entry) => ({ segments: acc.segments + entry.segments, bytes: acc.bytes + entry.bytes }), { segments: 0, bytes: 0 });
if (searchFiles.length) {
  await writeFile(join(outDir, 'search-manifest.json'), JSON.stringify({
    segment_chars: 700,
    books: searchFiles,
    total_segments: searchTotals.segments,
    total_bytes: searchTotals.bytes
  }));
  console.log(`search index: ${searchTotals.segments} segments, ${(searchTotals.bytes / 1048576).toFixed(1)} MB (${searchFiles.length} books)`);
}
await writeFile(join(outDir, 'index.json'), JSON.stringify({
  source: manifest.source, terms: manifest.terms, copyright_position: manifest.copyright_position,
  sections, books: index
}));
if (pin) await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\n${index.length}/${manifest.entries.length} books built, ${(bytes / 1048576).toFixed(1)} MB total`);
if (failed.length) console.log('not built:\n  ' + failed.join('\n  '));
