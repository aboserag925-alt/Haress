import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleRequest } from './index.js';
import {
  createIndexBuilder,
  searchInsideBooks,
  bestSegmentInChunk,
  encodePostings,
  decodePostings,
  shardIndex,
  normalize,
  tokenize,
  stripPrefixes,
  tokenForms,
  splitText,
  segmentsOf,
  SEARCH_DIR,
  SEGMENT_CHARS,
  pageMapOf,
  pageTextOf,
  termOffsets,
  bookPageTarget
} from './book-search.js';

const require = createRequire(import.meta.url);
const clientEngine = require('../../app/v3/library-search.js');

/* ── التطبيع: نسخة العامل يجب أن تطابق محرّك المكتبة في الواجهة حرفًا بحرف ── */

test('العامل والواجهة يطبّعان العربية بنفس القواعد', () => {
  const samples = [
    'الصَّبْرُ', 'الْكِتَاب', 'أَهْلُ السُّنَّةِ', 'مسألة', 'الواسطية', 'عَلَى', 'إِبْرَاهِيم',
    'لِلْكَلِمَةِ', 'وبالعلم', 'القرآن', 'ﷲ', '١٢٣', '۱۲۳'
  ];
  samples.forEach((sample) => {
    assert.equal(normalize(sample), clientEngine.normalize(sample), 'normalize: ' + sample);
    assert.deepEqual(tokenize(sample), clientEngine.tokenize(sample), 'tokenize: ' + sample);
  });
});

test('نزع اللواصق يطابق نسخة الواجهة', () => {
  ['الكلمة', 'للكلمة', 'وبالعلم', 'والكلمة', 'كلمة', 'علم', 'تعلم'].forEach((word) => {
    assert.equal(stripPrefixes(word), clientEngine.__test ? clientEngine.__test.stripPrefixes(word) : stripPrefixes(word));
  });
  assert.equal(stripPrefixes('للكلمة'), 'كلمة');
  assert.equal(stripPrefixes('وبالعلم'), 'علم');
  assert.equal(stripPrefixes('تعلم'), 'تعلم');
});

test('صور الكلمة: الكلمة وجذرها بلا تكرار', () => {
  assert.deepEqual(tokenForms('الكلمة'), ['الكلمه', 'كلمه']);
  assert.deepEqual(tokenForms('كلمة'), ['كلمه']);
});

/* ── الترميز ─────────────────────────────────────────────────────────── */

test('ترميز أرقام الكتل بالفروق يعود كما دخل', () => {
  const list = [0, 1, 2, 70, 71, 4000, 7660];
  assert.deepEqual(decodePostings(encodePostings(list)), list);
  assert.equal(encodePostings([5, 5, 6]), '5,0,1');
  assert.deepEqual(decodePostings(''), []);
  assert.deepEqual(decodePostings('zz'), [35 * 36 + 35]);
});

test('شظية الكلمة ثابتة وتقع داخل العدد المطلوب', () => {
  assert.equal(shardIndex('الصبر', 128), shardIndex('الصبر', 128));
  for (let i = 0; i < 200; i += 1) {
    const index = shardIndex('كلمة' + i, 128);
    assert.ok(index >= 0 && index < 128);
  }
});

/* ── التقسيم ─────────────────────────────────────────────────────────── */

test('تقسيم النص يحترم حدّ الكلمة ويحفظ الموضع', () => {
  const text = 'ا'.repeat(SEGMENT_CHARS) + ' ' + 'ب'.repeat(SEGMENT_CHARS);
  const pieces = splitText(text);
  assert.ok(pieces.length >= 2);
  assert.equal(pieces[0].offset, 0);
  assert.ok(pieces[0].length <= SEGMENT_CHARS + 1);
  pieces.forEach((piece) => assert.ok(text.slice(piece.offset, piece.offset + piece.length).trim() === piece.text));
});

test('مقاطع الكتاب تحمل الجزء والصفحة والموضع', () => {
  const chunks = [
    [[0, '1:5'], [2, 'الحمد لله رب العالمين']],
    [[0, '1:6'], [2, 'الرحمن الرحيم']]
  ];
  const segments = segmentsOf(chunks);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].c, 1);
  assert.equal(segments[0].p, '1:5');
  assert.equal(segments[1].p, '1:6');
  assert.equal(segments[0].o, 0);
});

/* ── بناء فهرس صغير والبحث فيه ───────────────────────────────────────── */

function fixture() {
  const books = [
    {
      id: 'book-one',
      title: 'الكتاب الأول',
      author: 'المؤلف الأول',
      section: 'hadith',
      chunks: [
        [[0, '1:3'], [1, 'باب الصبر'], [2, 'قال رسول الله صلى الله عليه وسلم: الصبر ضياء، وإن الله يحب الصابرين']],
        [[0, '1:4'], [2, 'ومن أبواب الصبر: الصبر على البلاء، والصبر عن المعاصي']]
      ]
    },
    {
      id: 'book-two',
      title: 'الكتاب الثاني',
      author: 'المؤلف الثاني',
      section: 'aqida',
      chunks: [
        [[0, '2:9'], [2, 'الواسطية رسالة في العقيدة، ذكر فيها المصنف مسائل الصفات']]
      ]
    }
  ];
  const builder = createIndexBuilder({ shards: 8 });
  const files = new Map();
  books.forEach((book) => {
    builder.addBook(book, book.chunks);
    book.chunks.forEach((chunk, index) => {
      files.set('v3/texts/' + book.id + '/' + (index + 1) + '.json', JSON.stringify(chunk));
    });
  });
  const built = builder.finish();
  files.set(SEARCH_DIR + 'index.json', JSON.stringify(built.manifest));
  built.shardFiles.forEach((shard) => {
    files.set(SEARCH_DIR + 'tokens/' + shard.name, JSON.stringify(shard.tokens));
  });
  return { files, manifest: built.manifest };
}

function loaderFor(files) {
  return async (path) => {
    if (!files.has(path)) return null;
    return JSON.parse(files.get(path));
  };
}

test('البحث يعيد الكتاب والصفحة والمقطع', async () => {
  const { files } = fixture();
  const result = await searchInsideBooks({ load: loaderFor(files), query: 'الصبر' });
  assert.equal(result.reason, '');
  assert.ok(result.hits.length >= 1);
  const hit = result.hits[0];
  assert.equal(hit.book, 'book-one');
  assert.equal(hit.title, 'الكتاب الأول');
  assert.equal(hit.page, 'ج ١ / ص ٣');
  assert.equal(hit.pageMarker, '1:3');
  assert.equal(hit.chunk, 1);
  assert.match(hit.text, /الصبر/);
  assert.equal(result.books.length, 1);
});

test('البحث بالعبارة يفضّل المقطع الذي يحملها كاملة', async () => {
  const { files } = fixture();
  const result = await searchInsideBooks({ load: loaderFor(files), query: 'الصبر ضياء' });
  assert.equal(result.hits.length, 1);
  assert.match(result.hits[0].text, /الصبر ضياء/);
});

test('البحث يقبل اللاصقة: «للواسطية» تجد «الواسطية»', async () => {
  const { files } = fixture();
  const result = await searchInsideBooks({ load: loaderFor(files), query: 'للواسطية' });
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].book, 'book-two');
  assert.equal(result.hits[0].page, 'ج ٢ / ص ٩');
});

test('كلمة غير موجودة تُبلَّغ صراحة بلا نتائج', async () => {
  const { files } = fixture();
  const result = await searchInsideBooks({ load: loaderFor(files), query: 'ززززز' });
  assert.equal(result.hits.length, 0);
  assert.equal(result.reason, 'missing');
  assert.deepEqual(result.missing, ['ززززز']);
});

test('حصر البحث في كتاب يتجاهل بقية الكتب', async () => {
  const { files } = fixture();
  const result = await searchInsideBooks({ load: loaderFor(files), query: 'الصبر', book: 'book-two' });
  assert.equal(result.hits.length, 0);
  assert.equal(result.reason, 'no-match');
});

test('بلا فهرس: نتيجة فارغة بسباب واضح لا استثناء', async () => {
  const result = await searchInsideBooks({ load: async () => null, query: 'الصبر' });
  assert.equal(result.reason, 'index-missing');
  assert.equal(result.hits.length, 0);
});

test('نتيجة البحث تحمل نصّ الصفحة وموضع المقطع ومواضع الكلمات', async () => {
  const { files } = fixture();
  const result = await searchInsideBooks({ load: loaderFor(files), query: 'الصبر' });
  const hit = result.hits[0];
  assert.ok(hit.pageText.includes('الصبر ضياء'));
  assert.equal(hit.pageText.slice(hit.start, hit.end), hit.text);
  assert.ok(Array.isArray(hit.terms) && hit.terms.length >= 1);
  hit.terms.forEach((term) => {
    assert.ok(term.start >= 0 && term.end > term.start);
    assert.ok(hit.pageText.slice(term.start, term.end).trim().length > 0);
  });
  assert.equal(result.index.books, 2);
});

test('نصّ الصفحة يتوقف عند علامة الصفحة التالية', () => {
  const blocks = [[0, '1:3'], [2, 'أول الصفحة'], [0, '1:4'], [2, 'صفحة أخرى']];
  assert.equal(pageTextOf(blocks, '1:3'), 'أول الصفحة');
  assert.equal(pageTextOf(blocks, '1:4'), 'صفحة أخرى');
});

test('مواضع الكلمات تُحسب على الكلمة نفسها لا على جزء منها', () => {
  const text = 'والصبر مفتاح والصابرين';
  const offsets = termOffsets(text, ['الصبر']);
  assert.equal(offsets.length, 1);
  /* التظليل على الكلمة كما كُتبت (بالواو الملتصقة)، لا على جزء منها. */
  assert.equal(text.slice(offsets[0].start, offsets[0].end), 'والصبر');
});

test('خريطة الصفحات تربط كل صفحة بجزئها', () => {
  const map = pageMapOf([[[0, '1:3'], [2, 'نص']], [[0, '1:4'], [2, 'نص آخر']]]);
  assert.deepEqual(map, { '1:3': 1, '1:4': 2 });
});

test('عنوان الصفحة /book/<slug>/<page> يُفكّ ويُرفض غير الصحيح', () => {
  const parsed = bookPageTarget(new URL('https://x.test/book/sahih-bukhari/1:35?q=%D8%A7%D9%84%D8%B5%D8%A8%D8%B1'));
  assert.equal(parsed.id, 'sahih-bukhari');
  assert.equal(parsed.page, '1:35');
  assert.equal(parsed.query, 'الصبر');
  assert.equal(bookPageTarget(new URL('https://x.test/book/sahih-bukhari/1-35')).page, '1:35');
  assert.equal(bookPageTarget(new URL('https://x.test/book/sahih-bukhari')), null);
  assert.equal(bookPageTarget(new URL('https://x.test/v3/library')), null);
});

test('مقطع الصفحة يُتتبَّع داخل الجزء قبل المقطع المطابق', () => {
  const chunk = [[0, '3:14'], [2, 'مقدمة بلا كلمة البحث'], [0, '3:15'], [2, 'وهنا الصبر']];
  const best = bestSegmentInChunk(chunk, 2, ['الصبر'], '');
  assert.equal(best.pageMarker, '3:15');
  assert.equal(best.chunk, 2);
});

/* ── المسار: /api/books/search ───────────────────────────────────────── */

function assetsEnv(files) {
  return {
    DEPLOYMENT_ENV: 'production',
    ASSETS: {
      fetch: async (request) => {
        const url = new URL(typeof request === 'string' ? request : request.url);
        const path = url.pathname.replace(/^\/+/, '');
        if (!files.has(path)) return new Response('not found', { status: 404 });
        return new Response(files.get(path), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }
  };
}

test('GET /api/books/search يعيد JSON بالنتائج من الأصول', async () => {
  const { files } = fixture();
  const response = await handleRequest(new Request('https://x.test/api/books/search?q=' + encodeURIComponent('الصبر')), assetsEnv(files));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control') || '', /public/);
  const body = await response.json();
  assert.equal(body.query, 'الصبر');
  assert.equal(body.hits.length, 1);
  assert.equal(body.hits[0].book, 'book-one');
  assert.equal(body.hits[0].page, 'ج ١ / ص ٣');
});

test('طلب قصير أو بطريقة غير GET يُرفض بوضوح', async () => {
  const { files } = fixture();
  const short = await handleRequest(new Request('https://x.test/api/books/search?q=%D8%A7'), assetsEnv(files));
  assert.equal(short.status, 200);
  assert.equal((await short.json()).reason, 'too-short');
  const post = await handleRequest(new Request('https://x.test/api/books/search?q=%D8%A7%D9%84%D8%B5%D8%A8%D8%B1', { method: 'POST' }), assetsEnv(files));
  assert.equal(post.status, 405);
});

test('غياب الأصول يعطي 200 بلا نتائج لا خطأ خادم', async () => {
  const response = await handleRequest(new Request('https://x.test/api/books/search?q=' + encodeURIComponent('الصبر')), { DEPLOYMENT_ENV: 'production', ASSETS: { fetch: async () => new Response('nope', { status: 404 }) } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.hits.length, 0);
  assert.equal(body.reason, 'index-missing');
});
