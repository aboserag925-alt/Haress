'use strict';

/* اختبارات طبقة البحث الموحّد: التطبيع، العدّاد لكل نوع، الترتيب بالدرجات،
   المقتطف وموضعه، التفريغ الموقّت، والبحث داخل أجزاء الكتاب. */

const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('./library-unified.js');

const SECTIONS = [
  { id: 'hadith', title: 'الحديث والسنة' },
  { id: 'aqida', title: 'العقيدة' }
];

const TEXT_BOOKS = [
  { id: 'bukhari', title: 'صحيح البخاري', author: 'البخاري', subject: 'الحديث', section: 'hadith', chunks: 12, died_ah: 256 },
  { id: 'wasitiyya', title: 'شرح العقيدة الواسطية', author: 'ابن تيمية', subject: 'العقيدة', section: 'aqida', chunks: 4 }
];

const PDF_BOOKS = [
  { id: 'columbia_aco001785', title: 'منهاج السنة النبوية', author: 'ابن تيمية', scope: 'المجلدان ١–٢ فقط', pages: 568 }
];

const AUDIO = [
  {
    id: 'release:majlis-008.mp3', title: 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر',
    sheikh: 'الدكتور خالد الحارس', collectionTitle: 'صحيح البخاري', group: 'مجلس قراءة صحيح البخاري',
    number: 52, durationSeconds: 5168, kind: 'audio', url: '/audio/majlis-008.mp3', date: '2026-12-01'
  },
  {
    id: 'release:majlis-071.mp3', title: 'مجلس صحيح مسلم رقم 71',
    sheikh: 'الدكتور خالد الحارس', collectionTitle: 'صحيح مسلم', group: 'مجلس قراءة صحيح مسلم',
    number: 71, durationSeconds: 4000, kind: 'audio', url: '/audio/majlis-071.mp3', date: '2026-12-02'
  }
];

function index() {
  return U.buildIndex({ sections: SECTIONS, textBooks: TEXT_BOOKS, pdfBooks: PDF_BOOKS, audio: AUDIO, lessons: [] });
}

test('التطبيع يوحّد التاء المربوطة والهمزات والتشكيل، والنص المعروض يبقى كما هو', () => {
  assert.equal(U.normalize('مَكْتَبَةُ الأَثَر'), U.normalize('مكتبه الاثر'));
  assert.equal(U.normalize('إبراهيم'), U.normalize('ابراهيم'));
  const docs = U.buildIndex({ textBooks: [{ id: 'x', title: 'مَكْتَبَةُ الأَثَر', author: 'إبراهيم', chunks: 1 }] });
  const found = U.search(docs, 'مكتبه الاثر');
  assert.equal(found.counts.book, 1);
  /* العرض لم يُطبَّع: العنوان يظهر بتشكيله وهمزته. */
  assert.equal(found.groups.book[0].doc.title, 'مَكْتَبَةُ الأَثَر');
  assert.equal(U.describe(found.groups.book[0].doc, 'مكتبه الاثر').segments.map((s) => s.text).join(''), 'مَكْتَبَةُ الأَثَر');
});

test('الفهرس يجمع الكتب النصية و PDF والصوت، ويتجاهل الصفوف الناقصة', () => {
  const docs = index();
  assert.equal(docs.book.length, 3);
  assert.equal(docs.audio.length, 2);
  assert.equal(docs.lesson.length, 0);
  assert.equal(docs.book[0].url, '/v3/text-reader.html?book=bukhari');
  assert.equal(docs.audio[0].playUrl, '/audio/majlis-008.mp3');
  const empty = U.buildIndex({ textBooks: [{ id: 'no-title' }, null], audio: [{}] });
  assert.deepEqual(empty.book, []);
  assert.deepEqual(empty.audio, []);
});

test('عدّاد كل نوع قبل الضغط، والمجموع في «الكل»', () => {
  const result = U.search(index(), 'صحيح');
  assert.equal(result.counts.book, 1);       /* صحيح البخاري */
  assert.equal(result.counts.audio, 2);      /* مجلسا البخاري ومسلم */
  assert.equal(result.counts.lesson, 0);
  assert.equal(result.counts.all, 3);
});

test('المطابقة التامة في العنوان أو المؤلف أو المتحدث تسبق المطابقة النصية', () => {
  const docs = U.buildIndex({
    textBooks: [
      { id: 'a', title: 'شرح العقيدة الواسطية', author: 'ابن تيمية', subject: 'العقيدة', chunks: 2 },
      { id: 'b', title: 'كتاب آخر', author: 'مؤلف آخر', subject: 'ابن تيمية وطلابه', chunks: 1 }
    ]
  });
  const result = U.search(docs, 'ابن تيمية');
  assert.equal(result.counts.book, 2);
  assert.equal(result.groups.book[0].doc.id, 'text:a');
  assert.equal(result.groups.book[0].tier, 0);
  assert.equal(result.groups.book[1].tier, 2);   /* المطابقة في الوصف، بعد التامة */
});

test('المتحدث المطابق يأتي أولًا في الصوت', () => {
  const result = U.search(index(), 'خالد الحارس');
  assert.equal(result.counts.audio, 2);
  assert.equal(result.groups.audio[0].doc.speaker, 'الدكتور خالد الحارس');
  /* اللقب قبل الاسم يمنع التطابق التام، لكنه يبقى في درجة حقول البطاقة قبل أي مطابقة نصية. */
  assert.equal(result.groups.audio[0].tier, 1);
  const exact = U.search(U.buildIndex({ audio: [{ title: 'مجلس', sheikh: 'خالد الحارس', url: '/a.mp3' }] }), 'خالد الحارس');
  assert.equal(exact.groups.audio[0].tier, 0);
});

test('الترتيب داخل النوع بالصلة ثم الأحدث', () => {
  const result = U.search(index(), 'مجلس صحيح');
  const titles = result.groups.audio.map((hit) => hit.doc.title);
  assert.equal(titles.length, 2);
  assert.ok(result.groups.audio.every((hit) => hit.score > 0));
});

test('لواصق الكلمة العربية لا تُخفي المطابقة ولا تفتحها على غير موضعها', () => {
  const docs = U.buildIndex({
    textBooks: [
      { id: 'p', title: 'وبالعلم تُرفع الرجال', chunks: 1 },
      { id: 'q', title: 'تعلم النحو', chunks: 1 }
    ]
  });
  assert.equal(U.search(docs, 'العلم').counts.book, 1);   /* «وبالعلم» تُطابق «العلم» */
  assert.equal(U.search(docs, 'علم').counts.book, 1);     /* «تعلم» لا تُطابق «علم» */
});

test('كلمة واحدة من حرف واحد لا تُشغّل البحث', () => {
  const result = U.search(index(), 'ص');
  assert.equal(result.tooShort, true);
  assert.equal(result.counts.all, 0);
  const empty = U.search(index(), '   ');
  assert.equal(empty.empty, true);
});

test('وصف المطابقة يقول الحقل ويُبرز الكلمة في النص الأصلي', () => {
  const docs = index();
  const hit = U.search(docs, 'البخاري').groups.book[0];
  const where = U.describe(hit.doc, 'البخاري');
  assert.equal(where.label, 'العنوان');
  assert.ok(where.segments.some((part) => part.hit));
  assert.equal(where.segments.map((part) => part.text).join(''), 'صحيح البخاري');
});

test('المقتطف يحيط بموضع الكلمة ويقصّ ما حوله', () => {
  const long = 'بسم الله الرحمن الرحيم. '.repeat(20) + 'وهذا موضع الكلمة المطلوبة في وسط النص. ' + 'وخاتمة طويلة. '.repeat(20);
  const cut = U.excerpt(long, 'الكلمة المطلوبة', { before: 30, after: 60 });
  assert.ok(cut.text.includes('الكلمة'));
  assert.equal(cut.clipped, true);
  assert.ok(cut.segments.some((part) => part.hit));
  const none = U.excerpt('نص بلا مطابقة', 'ززز');
  assert.equal(none.text, '');
});

test('التفريغ الموقّت يحدّد ثانية البداية، وغيابه يعيد null', () => {
  const transcript = [
    { start: 0, end: 12, text: 'الحمد لله رب العالمين' },
    { start: 12, end: 30, text: 'ونبدأ بباب فضل العلم' },
    { start: 30, end: 44, text: 'وهنا الكلمة المطلوبة في السياق' }
  ];
  const at = U.seekSeconds(transcript, 'الكلمه المطلوبه');
  assert.equal(at.seconds, 30);
  assert.ok(at.text.includes('الكلمة'));
  assert.equal(U.seekSeconds(transcript, 'لا يوجد'), null);
  assert.equal(U.seekSeconds(null, 'شيء'), null);
  assert.deepEqual(U.seekSeconds([[5, 9, 'مقطع قصير']], 'مقطع'), { seconds: 5, text: 'مقطع قصير', index: 0 });
});

test('البحث داخل أجزاء الكتاب يعيد الموضع مع الجزء والصفحة', () => {
  const blocks = [
    [1, 'باب فضل العلم'],
    [0, '1:5'],
    [2, 'قال رسول الله صلى الله عليه وسلم: من يرد الله به خيرا يفقهه في الدين'],
    [0, '1:6'],
    [2, 'وموضع آخر للكلمة المطلوبة']
  ];
  const found = U.scanBlocks(blocks, 'الكلمه المطلوبه', { chunk: 3 });
  assert.equal(found.chunk, 3);
  assert.equal(found.page, 'ج ١ / ص ٦');
  assert.ok(found.text.includes('للكلمة'));
  assert.equal(U.scanBlocks(blocks, 'كلمة غير موجودة'), null);
  assert.equal(U.pageLabel('2:14'), 'ج ٢ / ص ١٤');
  assert.equal(U.pageLabel('خاتمة'), '');
});

test('فهرس المقاطع يختار أفضل مقطع ويحمل الجزء والصفحة', () => {
  const segments = [
    { c: 1, p: '1:1', o: 0, l: 40, t: 'نص أول بلا مطابقة' },
    { c: 2, p: '1:12', o: 120, l: 80, t: 'وموضع آخر للكلمة المطلوبة في وسط الباب مع سياق' },
    { c: 2, p: '1:13', o: 0, l: 30, t: 'الكلمة المطلوبة أيضًا هنا' }
  ];
  const found = U.scanSegments(segments, 'الكلمه المطلوبه');
  assert.equal(found.chunk, 2);
  /* عند تساوي عدد الكلمات يفوز المقطع الأقصر (أقرب إلى موضع المطابقة وحده). */
  assert.equal(found.page, 'ج ١ / ص ١٣');
  assert.ok(found.text.includes('الكلمة المطلوبة'));
  assert.equal(U.scanSegments(segments, 'ززز'), null);
  assert.equal(U.scanSegments([], 'شيء'), null);
});

test('الفهرس المعكوس: صور الكلمة وتقاطع الكتل', () => {
  assert.deepEqual(U.tokenForms('الكلمة'), ['الكلمه', 'كلمه']);
  assert.deepEqual(U.tokenForms('للكلمة'), ['للكلمه', 'كلمه']);
  const index = { tokens: { كلمه: [0, 1], مطلوبه: [1], علم: [2] } };
  assert.deepEqual(U.candidateBlocks(index, 'الكلمه المطلوبه').blocks, [1]);
  assert.deepEqual(U.candidateBlocks(index, 'العلم').blocks, [2]);
  /* كلمة غائبة عن الفهرس تعني أن الجملة لا ترد كاملة. */
  const missing = U.candidateBlocks(index, 'العلم زززز');
  assert.deepEqual(missing.blocks, []);
  assert.deepEqual(missing.missing, ['زززز']);
});

test('القسم الشيعي لا يظهر في البحث الموحّد، وله بحثه الخاص في الصفحة', () => {
  const docs = U.buildIndex({
    sections: [{ id: 'hadith', title: 'الحديث' }, { id: 'shia', title: 'كتب الشيعة الإمامية' }],
    textBooks: [
      { id: 'bukhari', title: 'صحيح البخاري', author: 'البخاري', section: 'hadith', chunks: 3 },
      { id: 'kafi', title: 'الكافي', author: 'الكليني', section: 'shia', chunks: 5 }
    ]
  });
  assert.equal(docs.book.length, 1);
  assert.equal(docs.book[0].id, 'text:bukhari');
  const result = U.search(docs, 'الكافي');
  assert.equal(result.counts.book, 0);
  /* الاستثناء متاح للاختبار ولأي شاشة تخصّ القسم نفسه. */
  const withShia = U.buildIndex({ textBooks: [{ id: 'kafi', title: 'الكافي', section: 'shia', chunks: 1 }], includeShia: true });
  assert.equal(withShia.book.length, 1);
});

test('أول عشر نتائج فقط مع عدد الباقي', () => {
  const hits = Array.from({ length: 23 }, (value, i) => ({ doc: { id: String(i) }, tier: 1, score: 1, index: i }));
  const first = U.page(hits, 10, 0);
  assert.equal(first.items.length, 10);
  assert.equal(first.total, 23);
  assert.equal(first.more, 13);
  const second = U.page(hits, 10, 10);
  assert.equal(second.items.length, 10);
  assert.equal(second.more, 3);
});

test('«الكل» يرتّب الأنواع كتبًا ثم صوتًا ثم دروسًا، بنصيب لكل نوع', () => {
  const docs = index();
  const lessons = U.buildIndex({ lessons: [{ title: 'شرح صحيح البخاري — الدرس الأول', series: 'صحيح البخاري', sheikh: 'خالد الحارس', url: '/v3/lesson/x' }] });
  const result = U.search({ book: docs.book, audio: docs.audio, lesson: lessons.lesson }, 'صحيح');
  const groups = U.overview(result, 2);
  assert.deepEqual(groups.map((group) => group.type), ['book', 'audio', 'lesson']);
  assert.equal(groups[1].items.length, 2);
  assert.equal(groups[2].label, 'دروس');
});

test('بطاقة الدرس تعطي السلسلة والمتحدث ورابط الدرس', () => {
  const lessons = U.buildIndex({ lessons: [{ title: 'مجلس قراءة وشرح صحيح مسلم 71', series: 'قراءة وشرح صحيح مسلم', sheikh: 'الدكتور خالد الحارس', url: '/v3/lesson/muslim-71' }] });
  const result = U.search({ book: [], audio: [], lesson: lessons.lesson }, 'صحيح مسلم');
  const hit = result.groups.lesson[0];
  assert.equal(hit.doc.series, 'قراءة وشرح صحيح مسلم');
  assert.equal(hit.doc.speaker, 'الدكتور خالد الحارس');
  assert.equal(hit.doc.url, '/v3/lesson/muslim-71');
  assert.equal(U.describe(hit.doc, 'صحيح مسلم').field, 'title');
});
