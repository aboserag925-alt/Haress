// فهرس معكوس لبحث المكتبة داخل نصوص الكتب.
//
// التصميم: كلمة مطبَّعة → أرقام «كتل» (كل كتلة ٦٤ مقطعًا من ٧٠٠ حرف). الكتلة تشير إلى مقاطع
// النص الأصلية، والنص نفسه يبقى في ملفات شظايا تُطلب عند الحاجة فقط. السبب بالأرقام:
// فهرس كلمة→مقطع للمكتبة كاملة ≈ ١٠٠ ميجابايت (٢٤ مليون إشارة)، أما كلمة→كتلة فيبقى بضع
// ميجابايت، ويُقرأ نص الكتلة (≈٤٥ كيلوبايت) لتحديد الموضع والمقتطف.
//
// ملفات الكتاب:
//   index.json          { block_size, blocks, tokens }   — الفهرس المعكوس
//   segments.json       [[chunk, page, offset, length], …] — جدول المقاطع
//   blocks/<n>.json     ["نص المقطع", …]                 — نص مقاطع الكتلة n
// والتقسيم يضمن أن كل ملف تحت الحد المطلوب (٢٠ ميجابايت افتراضيًا).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const search = require('../../app/v3/library-search.js');
const unified = require('../../app/v3/library-unified.js');

export const BLOCK_SEGMENTS = 64;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MIN_TOKEN = 2;
const MAX_TOKEN = 30;

/* صور الكلمة الواحدة: الكلمة كما هي، وجذرها بعد نزع اللواصق (ال/وال/بال/لل…).
   الفهرس يخزّن الصورتين، والبحث يقبل أي صورة، فلا تُخفي «للكلمة» كلمةَ «الكلمة». */
export function tokenForms(token) {
  const forms = [];
  const add = (value) => {
    if (!value || value.length < MIN_TOKEN || value.length > MAX_TOKEN) return;
    if (forms.indexOf(value) < 0) forms.push(value);
  };
  add(token);
  add(unified.stripPrefixes(token));
  return forms;
}

/* كلمات المقطع بعد التطبيع (بكل صورها): بلا تكرار، وبلا كلمات من حرف واحد. */
export function tokensOf(text) {
  const out = [];
  const seen = new Set();
  search.tokenize(text).forEach((token) => {
    tokenForms(token).forEach((form) => {
      if (seen.has(form)) return;
      seen.add(form);
      out.push(form);
    });
  });
  return out;
}

/* جدول المقاطع + الحدود بين الكتل. */
export function buildTables(segments, blockSize = BLOCK_SEGMENTS) {
  const table = [];
  const blocks = [];
  (segments || []).forEach((segment, index) => {
    table.push([Number(segment.c) || 0, String(segment.p || ''), Number(segment.o) || 0, Number(segment.l) || 0]);
    if (index % blockSize === 0) blocks.push([index, 0]);
    blocks[blocks.length - 1][1] = index + 1;
  });
  return { table, blocks };
}

/* الفهرس المعكوس: كلمة → أرقام الكتل التي ترد فيها. */
export function buildInvertedIndex(segments, options = {}) {
  const blockSize = Number(options.blockSize) > 0 ? Number(options.blockSize) : BLOCK_SEGMENTS;
  const { table, blocks } = buildTables(segments, blockSize);
  const tokens = Object.create(null);
  (segments || []).forEach((segment, index) => {
    const block = Math.floor(index / blockSize);
    tokensOf(segment.t).forEach((token) => {
      const list = tokens[token] || (tokens[token] = []);
      if (list[list.length - 1] !== block) list.push(block);
    });
  });
  return { block_size: blockSize, blocks, segments: table, tokens };
}

/* الكتل التي تحتمل أن تحتوي كل كلمات البحث. تعيد أيضًا الكلمات الغائبة عن الفهرس. */
export function candidateBlocks(index, query) {
  const wanted = tokensOf(query);
  if (!wanted.length || !index || !index.tokens) return { blocks: [], missing: wanted, tokens: wanted };
  const missing = [];
  let blocks = null;
  search.tokenize(query).forEach((token) => {
    const lists = tokenForms(token).map((form) => index.tokens[form]).filter((list) => Array.isArray(list) && list.length);
    if (!lists.length) { missing.push(token); return; }
    const union = lists.reduce((acc, list) => acc.concat(list.filter((id) => acc.indexOf(id) < 0)), []);
    if (blocks === null) blocks = union;
    else blocks = blocks.filter((id) => union.indexOf(id) >= 0);
  });
  /* كلمة غائبة عن الفهرس تعني أن الجملة لا ترد كاملة، فلا كتل مرشحة. */
  return { blocks: missing.length ? [] : (blocks || []), missing, tokens: search.tokenize(query) };
}

/* حجم الفهرس بالبايت (JSON) — يُطبع في البناء ويُقارن بالحد. */
export function indexBytes(index) {
  return Buffer.byteLength(JSON.stringify({ block_size: index.block_size, blocks: index.blocks, tokens: index.tokens }), 'utf8');
}

/* تقسيم الكلمات على شظايا لا يتجاوز أي منها الحد: الشظايا تُطلب واحدة عند البحث. */
export function shardTokens(index, maxBytes = MAX_FILE_BYTES) {
  const names = Object.keys(index.tokens).sort();
  const shards = [];
  let current = Object.create(null);
  let bytes = 0;
  names.forEach((token) => {
    const piece = JSON.stringify(token) + ':' + JSON.stringify(index.tokens[token]);
    const size = Buffer.byteLength(piece, 'utf8') + 1;
    if (bytes + size > maxBytes && Object.keys(current).length) {
      shards.push({ name: 'tokens-' + shards.length + '.json', tokens: current });
      current = Object.create(null);
      bytes = 0;
    }
    current[token] = index.tokens[token];
    bytes += size;
  });
  if (Object.keys(current).length) shards.push({ name: 'tokens-' + shards.length + '.json', tokens: current });
  return shards;
}

/* تقرير الحجم: إجمالي الفهرس وأكبر ملف شظية. */
export function sizeReport(index, maxBytes = MAX_FILE_BYTES) {
  const shards = shardTokens(index, maxBytes);
  const sizes = shards.map((shard) => Buffer.byteLength(JSON.stringify(shard.tokens), 'utf8'));
  return {
    blocks: index.blocks.length,
    segments: index.segments.length,
    tokens: Object.keys(index.tokens).length,
    index_bytes: indexBytes(index),
    shards: shards.length,
    largest_shard_bytes: sizes.length ? Math.max(...sizes) : 0,
    over_limit: sizes.some((size) => size > maxBytes)
  };
}
