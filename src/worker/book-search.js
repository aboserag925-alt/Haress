'use strict';

/**
 * البحث داخل نصوص الكتب: فهرس معكوس يُبنى وقت البناء، وقراءة موضعية وقت الطلب.
 *
 * المشكلة التي يحلّها: نصوص المكتبة مقسّمة إلى أجزاء (~٢٠٠ ألف حرف للجزء)، فالبحث عن كلمة
 * بفحص الأجزاء واحدًا واحدًا يعني تنزيل عشرات الميجابايتات في المتصفح، أو مسح المكتبة كلها
 * في العامل عند كل طلب. الحل: فهرس كلمة ← أرقام كتل (الكتلة ٦٤ مقطعًا × ٧٠٠ حرف)،
 * فيُقرأ من الأصول ملف واحد صغير لكل كلمة، ثم يُقرأ نص الكتلة المرشّحة وحدها.
 *
 * الملفات (تُنتجها scripts/data/prepare-openiti-books.mjs إلى app/v3/texts/search/):
 *   index.json            بيان المكتبة: كل كتاب ومداه في الكتل والمقاطع.
 *   tokens/tokens-N.json  كلمة ← أرقام كتل مشفّرة base36 بالفروق.
 *   books/<id>.json       جدول مقاطع الكتاب: [الجزء، الصفحة، بداية المقطع، طوله، رقم البلوك].
 * والنصّ نفسه لا يُنسخ: يُقرأ من أجزاء القارئ نفسها (/v3/texts/<id>/<n>.json).
 *
 * التطبيع العربي هنا مطابق لمحرّك المكتبة في الواجهة (app/v3/library-search.js)،
 * ويحرس التطابق اختبار في book-search.test.mjs.
 */

export const SEARCH_DIR = 'v3/texts/search/';
export const SEGMENT_CHARS = 700;
export const BLOCK_SEGMENTS = 64;
export const SHARD_COUNT = 128;
export const MAX_QUERY_CHARS = 120;
export const MIN_TOKEN_CHARS = 2;
/* حدود العمل في الطلب الواحد: بحث بكلمات شائعة لا يقرأ مئات الأجزاء. */
export const MAX_CANDIDATE_BLOCKS = 40;
export const MAX_CHUNK_LOADS = 12;

/* ── التطبيع: نفس قواعد app/v3/library-search.js ─────────────────────── */

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const ALTERNATES = {
  '\u0622': '\u0627', '\u0623': '\u0627', '\u0625': '\u0627', '\u0671': '\u0627',
  '\u0649': '\u064A', '\u0626': '\u064A', '\u06CC': '\u064A',
  '\u0624': '\u0648',
  '\u0629': '\u0647',
  '\u06A9': '\u0643'
};

export function normalize(value) {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(DIACRITICS, '');
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    const code = text.charCodeAt(i);
    if (code >= 0x0660 && code <= 0x0669) out += String.fromCharCode(code - 0x0660 + 48);
    else if (code >= 0x06F0 && code <= 0x06F9) out += String.fromCharCode(code - 0x06F0 + 48);
    else if (ch === '\u0621') continue;
    else out += ALTERNATES[ch] || ch;
  }
  return out.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function tokenize(value) {
  const text = normalize(value).replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const tokens = [];
  text.split(' ').filter(Boolean).forEach((part) => { if (tokens.indexOf(part) < 0) tokens.push(part); });
  return tokens;
}

/* اللواصق التي تُلصق بالكلمة فتُخفي أولها: «للكلمة» و«وبالعلم» و«والكلمة». */
const COMPOUND = ['وبال', 'وال', 'بال', 'كال', 'فال', 'ولل', 'لل', 'ال'];
const SINGLE = 'وفبكل';

export function stripPrefixes(word) {
  let value = String(word || '');
  for (let i = 0; i < COMPOUND.length; i += 1) {
    const prefix = COMPOUND[i];
    if (value.length > prefix.length + 1 && value.indexOf(prefix) === 0) { value = value.slice(prefix.length); break; }
  }
  if (value.length >= 5 && SINGLE.indexOf(value.charAt(0)) >= 0) value = value.slice(1);
  if (value.length > 3 && value.slice(0, 2) === '\u0627\u0644') value = value.slice(2);
  return value;
}

export function wordHas(haystack, token) {
  if (!haystack || !token) return false;
  const target = stripPrefixes(token);
  if (!target) return false;
  const words = String(haystack).split(' ');
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!word) continue;
    if (word === token || word === target) return true;
    const bare = stripPrefixes(word);
    if (bare === target || bare.indexOf(target) === 0) return true;
  }
  return false;
}

export function hasAll(text, tokens) {
  for (let i = 0; i < tokens.length; i += 1) if (!wordHas(text, tokens[i])) return false;
  return true;
}

/* صور الكلمة كما تُخزَّن في الفهرس: الكلمة، وجذرها بعد نزع اللواصق. */
export function tokenForms(token) {
  const value = normalize(token);
  if (!value) return [];
  const forms = [value];
  const core = stripPrefixes(value);
  if (core && core !== value && core.length >= MIN_TOKEN_CHARS) forms.push(core);
  return forms;
}

/* كلمات المقطع بكل صورها، بلا تكرار وبلا كلمات من حرف واحد. */
export function tokensOf(text) {
  const out = [];
  const seen = new Set();
  tokenize(text).forEach((token) => {
    tokenForms(token).forEach((form) => {
      if (form.length < MIN_TOKEN_CHARS || form.length > 40 || seen.has(form)) return;
      seen.add(form);
      out.push(form);
    });
  });
  return out;
}

/* ── تقسيم النص: مقطع ثابت الطول، وعلامة الصفحة من نسخة المصدر ──────── */

const PAGE_MARKER = /^\s*(\d+)\s*:\s*(\d+)\s*$/;

export function splitText(text, size = SEGMENT_CHARS) {
  const value = String(text == null ? '' : text);
  const out = [];
  let at = 0;
  while (at < value.length) {
    let end = Math.min(value.length, at + size);
    if (end < value.length) {
      const space = value.lastIndexOf(' ', end);
      if (space > at + Math.floor(size / 2)) end = space;
    }
    const body = value.slice(at, end).trim();
    if (body) out.push({ offset: at, length: end - at, text: body });
    at = end;
  }
  return out;
}

/**
 * مقاطع كتاب من أجزائه: كل مقطع يحمل جزأه وصفحته وموضعه داخل نصّ البلوك، ورقم كتلته.
 * علامة الصفحة ([0, "الجزء:الصفحة"]) تسري على ما بعدها حتى تظهر علامة أخرى.
 */
export function segmentsOf(chunks, options = {}) {
  const blockSize = Number(options.blockSize) > 0 ? Number(options.blockSize) : BLOCK_SEGMENTS;
  const segments = [];
  let blockBase = 0;
  (chunks || []).forEach((blocks, chunkIndex) => {
    const chunk = chunkIndex + 1;
    let page = '';
    let inChunk = 0;
    (blocks || []).forEach((block, blockIndex) => {
      if (!Array.isArray(block)) return;
      const type = Number(block[0]);
      const text = String(block[1] == null ? '' : block[1]);
      if (type === 0) {
        const match = PAGE_MARKER.exec(text);
        if (match && Number(match[2]) > 0) page = Number(match[1]) + ':' + Number(match[2]);
        return;
      }
      if (type !== 2 || !text.trim()) return;
      splitText(text).forEach((piece) => {
        segments.push({
          c: chunk,
          p: page,
          o: piece.offset,
          l: piece.length,
          b: blockIndex,
          text: piece.text,
          /* الكتلة لا تتعدى الجزء: كل كتلة تخصّ جزءًا واحدًا، فيكفي رقم واحد للانتقال إليه. */
          block: blockBase + Math.floor(inChunk / blockSize)
        });
        inChunk += 1;
      });
    });
    blockBase += Math.ceil(inChunk / blockSize);
  });
  return segments;
}

/* خريطة الصفحة ← الجزء: تُبنى مع النصّ، فيفتح رابط /book/<slug>/<page> جزأه بلا مسح. */
export function pageMapOf(chunks) {
  const map = {};
  (chunks || []).forEach((blocks, index) => {
    (blocks || []).forEach((block) => {
      if (!Array.isArray(block) || Number(block[0]) !== 0) return;
      const match = PAGE_MARKER.exec(String(block[1] == null ? '' : block[1]));
      if (!match || !(Number(match[2]) > 0)) return;
      const marker = Number(match[1]) + ':' + Number(match[2]);
      if (!(marker in map)) map[marker] = index + 1;
    });
  });
  return map;
}

/* ── الترميز: أرقام كتل تصاعدية ← نص base36 بالفروق ─────────────────── */

export function encodePostings(list) {
  const parts = [];
  let previous = 0;
  for (let i = 0; i < list.length; i += 1) {
    const id = Number(list[i]);
    if (!Number.isFinite(id) || id < previous) continue;
    parts.push((id - previous).toString(36));
    previous = id;
  }
  return parts.join(',');
}

export function decodePostings(value) {
  const out = [];
  if (typeof value !== 'string' || !value) return out;
  let previous = 0;
  value.split(',').forEach((part) => {
    const delta = parseInt(part, 36);
    if (!Number.isFinite(delta) || delta < 0) return;
    previous += delta;
    out.push(previous);
  });
  return out;
}

/* رقم الشظية من الكلمة: FNV-1a، ثابت بين البناء والبحث. */
export function shardIndex(token, count = SHARD_COUNT) {
  let hash = 2166136261;
  const value = String(token || '');
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % count;
}

/* ── بناء الفهرس (وقت البناء) ───────────────────────────────────────── */

/**
 * يجمع كتبًا في فهرس واحد: كل كتاب يُضاف بمداه، والكتل تُرقَّم تتابعيًا في المكتبة كلها
 * حتى يُطلب ملف شظية واحد لكل كلمة بدل ملف لكل كتاب.
 */
export function createIndexBuilder(options = {}) {
  const blockSize = Number(options.blockSize) > 0 ? Number(options.blockSize) : BLOCK_SEGMENTS;
  const shards = Number(options.shards) > 0 ? Number(options.shards) : SHARD_COUNT;
  const postings = new Map();
  const books = [];
  let segmentFrom = 0;
  let blockFrom = 0;

  function addBook(meta, chunks) {
    const segments = segmentsOf(chunks, { blockSize });
    if (!segments.length) return null;
    const blocks = segments[segments.length - 1].block + 1;
    const local = new Map();
    segments.forEach((segment) => {
      tokensOf(segment.text).forEach((token) => {
        const list = local.get(token) || [];
        if (list[list.length - 1] !== segment.block) list.push(segment.block);
        local.set(token, list);
      });
    });
    local.forEach((list, token) => {
      const target = postings.get(token) || [];
      list.forEach((id) => { if (target[target.length - 1] !== blockFrom + id) target.push(blockFrom + id); });
      postings.set(token, target);
    });
    /* جزء كل كتلة: رقم واحد لكل كتلة، فيعرف البحث من البيان أي جزء يقرأ لكتلة مرشّحة
       بدل تنزيل جدول مقاطع كامل لكل كتاب. */
    const chunkOfBlock = [];
    segments.forEach((segment) => { chunkOfBlock[segment.block] = segment.c; });
    const book = {
      id: String(meta.id),
      title: String(meta.title || ''),
      author: String(meta.author || ''),
      section: String(meta.section || ''),
      chunks: (chunks || []).length,
      from: segmentFrom,
      count: segments.length,
      block_from: blockFrom,
      blocks,
      chunk_of_block: chunkOfBlock.join(',')
    };
    books.push(book);
    segmentFrom += segments.length;
    blockFrom += blocks;
    return { book };
  }

  function finish() {
    const buckets = Array.from({ length: shards }, () => ({}));
    postings.forEach((list, token) => { buckets[shardIndex(token, shards)][token] = encodePostings(list); });
    return {
      manifest: {
        version: 1,
        segment_chars: SEGMENT_CHARS,
        block_size: blockSize,
        shards,
        total_books: books.length,
        total_segments: segmentFrom,
        total_blocks: blockFrom,
        books
      },
      shardFiles: buckets.map((tokens, index) => ({ name: 'tokens-' + index + '.json', tokens }))
    };
  }

  return { addBook, finish };
}

/* ── البحث (وقت الطلب) ──────────────────────────────────────────────── */

function emptyResult(query, extra) {
  return { query: String(query || ''), tokens: [], missing: [], total: 0, books: [], hits: [], ...(extra || {}) };
}

function bookOfBlock(manifest, blockId) {
  const books = Array.isArray(manifest && manifest.books) ? manifest.books : [];
  for (let i = 0; i < books.length; i += 1) {
    const book = books[i];
    if (blockId >= book.block_from && blockId < book.block_from + book.blocks) return book;
  }
  return null;
}

function formatPage(marker) {
  const parts = String(marker || '').split(':');
  if (parts.length !== 2) return '';
  const volume = Number(parts[0]);
  const page = Number(parts[1]);
  if (!Number.isFinite(page) || page <= 0) return '';
  const arabic = (value) => String(value).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.charAt(Number(d)));
  return volume > 0 ? 'ج ' + arabic(volume) + ' / ص ' + arabic(page) : 'ص ' + arabic(page);
}

/* نصّ الصفحة: كل بلوكات النصّ من علامة الصفحة إلى العلامة التالية، بلا علامات ولا عناوين. */
export function pageTextOf(blocks, pageMarker) {
  let page = '';
  let started = false;
  const parts = [];
  (blocks || []).forEach((block) => {
    if (!Array.isArray(block)) return;
    const type = Number(block[0]);
    const text = String(block[1] == null ? '' : block[1]);
    if (type === 0) {
      const match = PAGE_MARKER.exec(text);
      if (match && Number(match[2]) > 0) {
        const marker = Number(match[1]) + ':' + Number(match[2]);
        if (started && marker !== pageMarker) { page = marker; return; }
        page = marker;
        if (marker === pageMarker) started = true;
      }
      return;
    }
    if (!started) return;
    if (type !== 2) return;
    if (page !== pageMarker) return;
    if (!text.trim()) return;
    parts.push(text);
  });
  return parts.join('\n');
}

/* مواضع كلمات البحث داخل نصّ الصفحة: بداية ونهاية كل كلمة مطابقة، بمقارنة مطبَّعة
   والحدود على الكلمة نفسها — هذه المواضع هي ما يُظلَّل في المتصفح (::highlight). */
export function termOffsets(pageText, tokens) {
  const out = [];
  const text = String(pageText || '');
  if (!text || !Array.isArray(tokens) || !tokens.length) return out;
  const wordPattern = /[\p{L}\p{N}]+/gu;
  let match;
  while ((match = wordPattern.exec(text)) !== null) {
    const raw = match[0];
    const normalized = normalize(raw);
    if (!normalized) continue;
    const bare = stripPrefixes(normalized);
    const hit = tokens.some((token) => {
      const target = stripPrefixes(token);
      return normalized === token || normalized === target || bare === target || bare.indexOf(target) === 0;
    });
    if (hit) out.push({ start: match.index, end: match.index + raw.length, term: raw });
  }
  return out;
}

/* أفضل مقطع في جزء من الكتاب: العبارة كما كُتبت إن وُجدت، وإلا أول مقطع يحمل كل كلمات البحث.
   ومع المقطع: نصّ صفحته كاملًا وموضع المقطع فيها، فيُظلَّل النصّ في المتصفح بلا صورة ولا تخمين. */
export function bestSegmentInChunk(blocks, chunkNumber, tokens, phrase) {
  let page = '';
  let best = null;
  (blocks || []).forEach((block) => {
    if (!Array.isArray(block)) return;
    const type = Number(block[0]);
    const text = String(block[1] == null ? '' : block[1]);
    if (type === 0) {
      const match = PAGE_MARKER.exec(text);
      if (match && Number(match[2]) > 0) page = Number(match[1]) + ':' + Number(match[2]);
      return;
    }
    if (type !== 2 || !text.trim()) return;
    splitText(text).forEach((piece) => {
      const flat = normalize(piece.text);
      /* العبارة كاملة أقوى من مجرد اجتماع الكلمات في المقطع. */
      const exact = Boolean(phrase) && flat.indexOf(phrase) >= 0;
      if (!exact && !hasAll(flat, tokens)) return;
      const rank = exact ? 2 : 1;
      /* أول موضع في الجزء هو النتيجة، إلا أن تظهر العبارة كاملة بعد مقطع مجرّد المطابقة. */
      if (best && (rank <= best.rank)) return;
      best = { chunk: chunkNumber, pageMarker: page, offset: piece.offset, length: piece.length, text: piece.text, rank };
    });
  });
  if (!best) return null;
  const pageText = pageTextOf(blocks, best.pageMarker);
  const start = pageText.indexOf(best.text);
  return {
    chunk: best.chunk,
    pageMarker: best.pageMarker,
    offset: best.offset,
    length: best.length,
    text: best.text,
    pageText,
    start: start >= 0 ? start : 0,
    end: start >= 0 ? start + best.text.length : 0
  };
}

/**
 * البحث داخل نصوص الكتب.
 * load(path) يعيد JSON من الأصول (أو null إن غاب)، والمسار من جذر الموقع بلا شرطة أولى.
 * يعيد { query, tokens, missing, total, books, hits } — وكل نتيجة: الكتاب والصفحة والمقطع.
 */
export async function searchInsideBooks(options) {
  const opts = options || {};
  const load = opts.load;
  const query = String(opts.query || '').slice(0, MAX_QUERY_CHARS).trim();
  const limit = Math.min(Math.max(Number(opts.limit) || 6, 1), 20);
  const onlyBook = String(opts.book || '').trim();
  if (typeof load !== 'function') throw new Error('searchInsideBooks needs a loader');
  if (normalize(query).length < MIN_TOKEN_CHARS) return emptyResult(query, { reason: 'too-short' });

  const tokens = tokenize(query);
  if (!tokens.length) return emptyResult(query, { reason: 'too-short' });

  const manifest = await load(SEARCH_DIR + 'index.json');
  if (!manifest || !Array.isArray(manifest.books) || !manifest.books.length) {
    return emptyResult(query, { reason: 'index-missing', tokens });
  }
  const shards = Number(manifest.shards) > 0 ? Number(manifest.shards) : SHARD_COUNT;

  /* لكل كلمة: كتلتها من الشظية، مع صورتها منزوعة اللاصقة. */
  const perToken = [];
  const missing = [];
  for (const token of tokens) {
    const union = new Set();
    for (const form of tokenForms(token)) {
      const shard = await load(SEARCH_DIR + 'tokens/tokens-' + shardIndex(form, shards) + '.json');
      if (!shard) continue;
      const encoded = shard[form];
      if (!encoded) continue;
      decodePostings(encoded).forEach((id) => union.add(id));
    }
    if (!union.size) missing.push(token);
    perToken.push({ token, blocks: union });
  }
  if (missing.length) return emptyResult(query, { tokens, missing, reason: 'missing' });

  /* الكتل المرشّحة: نبدأ بأندر كلمة (أقصر قائمة) ونرتّب كتلها بعدد الكلمات التي ترد فيها،
     فلا تُقرأ مئات الكتل عند بحث بكلمات شائعة، ثم يُتحقَّق من كل كتلة في نصّها. */
  const rarest = perToken.slice().sort((left, right) => left.blocks.size - right.blocks.size)[0];
  const score = new Map();
  perToken.forEach(({ blocks }) => { blocks.forEach((id) => score.set(id, (score.get(id) || 0) + 1)); });
  let candidates = Array.from(rarest.blocks)
    .sort((left, right) => (score.get(right) - score.get(left)) || (left - right))
    .map((id) => ({ id, hits: score.get(id) || 0 }));

  if (onlyBook) {
    const book = manifest.books.find((entry) => entry.id === onlyBook);
    if (!book) return emptyResult(query, { tokens, reason: 'unknown-book' });
    const from = book.block_from;
    const to = from + book.blocks;
    candidates = candidates.filter((entry) => entry.id >= from && entry.id < to);
  }
  if (!candidates.length) return emptyResult(query, { tokens, reason: 'no-match' });

  const phrase = tokens.length > 1 ? normalize(query) : '';
  const books = [];
  const hits = [];
  const chunkCache = new Map();
  const scanned = new Set();
  const perBook = new Map();
  let examined = 0;
  /* كتاب واحد يظهر مرة في نتيجة المكتبة كلها، ومرتين لو البحث محصورًا في كتاب واحد. */
  const maxPerBook = onlyBook ? 2 : 1;

  for (const candidate of candidates) {
    if (hits.length >= limit || examined >= MAX_CANDIDATE_BLOCKS || scanned.size >= MAX_CHUNK_LOADS) break;
    examined += 1;
    const book = bookOfBlock(manifest, candidate.id);
    if (!book || (perBook.get(book.id) || 0) >= maxPerBook) continue;
    const chunkNumbers = String(book.chunk_of_block || '').split(',');
    const chunkNumber = Number(chunkNumbers[candidate.id - book.block_from]);
    if (!Number.isFinite(chunkNumber) || chunkNumber <= 0) continue;
    const cacheKey = book.id + '/' + chunkNumber;
    if (scanned.has(cacheKey)) continue;
    let chunkBlocks = chunkCache.get(cacheKey);
    if (chunkBlocks === undefined) {
      chunkBlocks = await load('v3/texts/' + encodeURIComponent(book.id) + '/' + chunkNumber + '.json');
      chunkCache.set(cacheKey, chunkBlocks);
    }
    if (!Array.isArray(chunkBlocks)) continue;
    scanned.add(cacheKey);
    const best = bestSegmentInChunk(chunkBlocks, chunkNumber, tokens, phrase);
    if (!best) continue;
    perBook.set(book.id, (perBook.get(book.id) || 0) + 1);
    if (!books.some((entry) => entry.id === book.id)) {
      books.push({ id: book.id, title: book.title, author: book.author, section: book.section });
    }
    hits.push({
      book: book.id,
      title: book.title,
      author: book.author,
      section: book.section,
      page: formatPage(best.pageMarker),
      pageMarker: best.pageMarker,
      chunk: best.chunk,
      offset: best.offset,
      length: best.length,
      text: best.text,
      pageText: best.pageText,
      start: best.start,
      end: best.end,
      terms: termOffsets(best.pageText, tokens)
    });
  }

  return {
    query,
    tokens,
    missing: [],
    total: hits.length,
    books,
    hits,
    index: {
      books: Number(manifest.total_books) || manifest.books.length,
      segments: Number(manifest.total_segments) || 0,
      block_size: Number(manifest.block_size) || BLOCK_SEGMENTS
    },
    reason: hits.length ? '' : 'no-match'
  };
}

/* ── مسار العامل: GET /api/books/search?q=…&book=…&limit=… ──────────── */

const ASSET_CACHE_SECONDS = 86400;
const RESPONSE_CACHE_SECONDS = 600;

function jsonResponse(status, payload, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...(extraHeaders || {})
    }
  });
}

/* قارئ أصول مع كاش الحافة: الفهرس والأجزاء ثابتة، فلا تُقرأ من الأصول عند كل طلب. */
export function createAssetLoader(env, origin, fetchImpl) {
  const assets = env && env.ASSETS;
  const store = (() => { try { return typeof caches !== 'undefined' && caches && caches.default ? caches.default : null; } catch { return null; } })();
  const memo = new Map();
  let loads = 0;
  async function load(path) {
    if (memo.has(path)) return memo.get(path);
    if (loads >= 48) return null;
    loads += 1;
    const href = String(origin || '').replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '');
    const key = (() => { try { return new Request(href, { method: 'GET' }); } catch { return null; } })();
    if (store && key) {
      try {
        const hit = await store.match(key);
        if (hit) { const parsed = await hit.json(); memo.set(path, parsed); return parsed; }
      } catch { /* الكاش اختياري */ }
    }
    if (!assets || typeof assets.fetch !== 'function') return null;
    const response = await assets.fetch(new Request(href, { method: 'GET', headers: { Accept: 'application/json' } }));
    if (!response || !response.ok) { memo.set(path, null); return null; }
    const text = await response.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    memo.set(path, parsed);
    if (store && key && parsed !== null) {
      try {
        await store.put(key, new Response(text, {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + ASSET_CACHE_SECONDS }
        }));
      } catch { /* الكاش اختياري */ }
    }
    return parsed;
  }
  return load;
}

export async function bookSearchRoute(request, env, fetchImpl) {
  let url;
  try { url = new URL(request.url); } catch { return null; }
  if (url.pathname !== '/api/books/search') return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET, HEAD' });
  }
  const query = String(url.searchParams.get('q') || '').slice(0, MAX_QUERY_CHARS).trim();
  if (normalize(query).length < MIN_TOKEN_CHARS) {
    return jsonResponse(200, emptyResult(query, { reason: 'too-short' }), { 'Cache-Control': 'public, max-age=60' });
  }
  const load = createAssetLoader(env, url.origin, fetchImpl);
  let result;
  try {
    result = await searchInsideBooks({
      load,
      query,
      book: url.searchParams.get('book') || '',
      limit: url.searchParams.get('limit') || undefined
    });
  } catch (error) {
    return jsonResponse(503, { error: 'تعذّر البحث داخل الكتب الآن.' }, { 'Cache-Control': 'no-store' });
  }
  const body = JSON.stringify(result);
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': result.hits.length ? 'public, max-age=' + RESPONSE_CACHE_SECONDS : 'public, max-age=60',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Accept-Encoding'
    }
  });
}

/* ── عنوان الصفحة: /book/<slug>/<page>?q=<كلمة> ─────────────────────── */

/**
 * يفكّ عنوان الصفحة نفسه: /book/sahih-bukhari/1:35?q=الصبر
 * الصفحة بترقيم نسخة المصدر («الجزء:الصفحة»)، وتُقبل أيضًا بصيغة 1-35.
 */
export function bookPageTarget(value) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value)); } catch { return null; }
  const match = /^\/book\/([a-z0-9-]{1,80})\/([0-9]{1,4}(?::|-)[0-9]{1,5})\/?$/i.exec(url.pathname);
  if (!match) return null;
  const page = match[2].replace('-', ':');
  const parts = page.split(':');
  if (!Number(parts[0]) || !Number(parts[1])) return null;
  const query = String(url.searchParams.get('q') || '').slice(0, MAX_QUERY_CHARS);
  return { id: match[1].toLowerCase(), page, query };
}
