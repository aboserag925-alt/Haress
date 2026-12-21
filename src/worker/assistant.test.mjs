// مساعد حارس: الاسترجاع، والنطاقين المنفصلين، وحدود الاستخدام، وردّ «اسأل الشيخ»،
// والصياغة بـWorkers AI مع بديل بلا نموذج. كل الاختبارات بلا شبكة: ملفات الموقع تُحاكى.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  ASK_PATH,
  NOT_FOUND,
  SUBSCRIPTION_ANSWER,
  SITE_FACTS,
  assistantRoute,
  buildCatalog,
  classifyQuestion,
  normalize,
  tokenize,
  questionTokens,
  retrieve,
  sanitizeAnswer,
  greetingAnswer,
  searchAnswer,
  APP_NEUTRAL_ANSWER,
  isPaymentTalk,
  askRecord,
  FEEDBACK_PATH,
  hasBannedPhrase,
  clampAnswer,
  composeMessages,
  loadCatalog,
  resetCatalogCache,
  subscriptionSources,
  reserveAiCall
} from './assistant.js';

const require = createRequire(import.meta.url);
const librarySearch = require('../../app/v3/library-search.js');

const ORIGIN = 'https://horrass96.com';

function textsIndex() {
  return {
    sections: [
      { id: 'hadith', title: 'الحديث والسنة' },
      { id: 'aqida', title: 'العقيدة' },
      { id: 'shia', title: 'كتب الشيعة الإمامية' }
    ],
    books: [
      { id: 'sahih-bukhari', title: 'صحيح البخاري', author: 'الإمام البخاري', subject: 'الحديث', section: 'hadith', chunks: 300 },
      { id: 'al-aqida-al-wasitiyya', title: 'العقيدة الواسطية', author: 'ابن تيمية', subject: 'العقيدة', section: 'aqida', chunks: 20 },
      { id: 'al-kafi', title: 'الكافي', author: 'الكليني', subject: 'حديث شيعي', section: 'shia', chunks: 120 }
    ]
  };
}

function audioArchive() {
  return {
    published: true,
    collections: [
      { id: 'muslim', title: 'صحيح مسلم' },
      { id: 'hidden-one', title: 'مجموعة مسودة', hidden: true }
    ],
    items: [
      { release: true, file: 'majlis-041.mp3', title: 'مجلس صحيح مسلم رقم 41', sheikh: 'الدكتور خالد الحارس', group: 'مجلس قراءة صحيح مسلم', number: 41, collection: 'muslim' },
      { release: false, file: 'majlis-042.mp3', title: 'مجلس صحيح مسلم رقم 42', sheikh: 'الدكتور خالد الحارس', collection: 'muslim' },
      { release: true, file: 'majlis-099.mp3', title: 'مجلس مسودة', sheikh: 'الدكتور خالد الحارس', collection: 'hidden-one' },
      { release: true, file: 'ملف غير صالح.mp3', title: 'ملف غريب', sheikh: 'الدكتور خالد الحارس', collection: 'muslim' }
    ]
  };
}

function fakeAssets(map) {
  return {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const body = map[path];
      if (!body) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  };
}

function fakeEnv(extra) {
  return {
    ASSETS: fakeAssets({
      '/v3/texts/index.json': textsIndex(),
      '/books.json': [{ id: 'columbia_aco001785', title: 'منهاج السنة النبوية', author: 'ابن تيمية', pages: 568 }],
      '/v3/archive-audio.json': audioArchive(),
      '/v3/archive/archive-data.json': { subjects: [{ title: 'العقيدة', lessons: [{ title: 'شرح الواسطية', resources: [{ title: 'الدرس الأول من شرح الواسطية', url: '/v3/lesson/wasitiyya-1', type: 'video' }] }] }] },
      '/v3/library-videos.json': { sections: { bukhari: { 147: { id: 'LzZ4qIDRWJY', title: 'مجلس قراءة صحيح البخاري 147' } } } }
    }),
    ...extra
  };
}

function ask(env, body, headers) {
  return assistantRoute(new Request(ORIGIN + ASK_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.7', ...(headers || {}) },
    body: JSON.stringify(body)
  }), env, globalThis.fetch);
}

async function payload(response) {
  assert.equal(response.status, 200);
  return response.json();
}

test('التطبيع والتقطيع نفس محرّك المكتبة، فلا يختلف تطبيعان في موقع واحد', () => {
  const samples = [
    'صحيح البخاري',
    'العقيدةُ الواسطية',
    'إستَراحة أهل الأَثَر',
    'مُجَلَّد ١٢ من الكَفَارات',
    'شرح صحيح مسلم ٤١',
    'كتاب التوحيد ـ باب',
    'Kitaab al-Tawheed',
    'أصول الفقه'
  ];
  samples.forEach((sample) => {
    assert.equal(normalize(sample), librarySearch.normalize(sample), sample);
    assert.deepEqual(tokenize(sample), librarySearch.tokenize(sample), sample);
  });
});

test('الفهرس يفصل النطاقين ويستبعد غير المنشور والروابط غير الصالحة', () => {
  const catalog = buildCatalog({
    texts: textsIndex(),
    audio: audioArchive(),
    books: [{ id: 'columbia_aco001785', title: 'منهاج السنة النبوية', author: 'ابن تيمية', pages: 568 }]
  });
  const shia = catalog.filter((item) => item.scope === 'shia');
  assert.equal(shia.length, 1);
  assert.equal(shia[0].title, 'الكافي');

  const titles = catalog.map((item) => item.title);
  assert.ok(titles.includes('صحيح البخاري'));
  assert.ok(titles.includes('مجلس صحيح مسلم رقم 41'));
  assert.ok(!titles.includes('مجلس صحيح مسلم رقم 42'), 'التسجيل غير المنشور لا يدخل');
  assert.ok(!titles.includes('مجلس مسودة'), 'المجموعة المخفية لا تدخل');
  assert.ok(!titles.includes('ملف غريب'), 'اسم ملف غير صالح لا يُبنى منه رابط');

  catalog.forEach((item) => {
    assert.ok(/^(https:\/\/|\/)/.test(item.url), 'كل رابط إما https أو مسار داخلي: ' + item.url);
  });
});

test('الاسترجاع: النطاق العام لا يرى كتب الشيعة، ونطاقها لا يرى غيره', () => {
  const catalog = buildCatalog({ texts: textsIndex(), audio: audioArchive() });
  const site = retrieve('الكافي الكليني', catalog, { scope: 'site' });
  assert.equal(site.length, 0);

  const shia = retrieve('الكافي الكليني', catalog, { scope: 'shia' });
  assert.equal(shia.length, 1);
  assert.equal(shia[0].title, 'الكافي');

  const majlis = retrieve('فين تسجيل مجلس صحيح مسلم', catalog, { scope: 'site' });
  assert.ok(majlis.length >= 1);
  assert.match(majlis[0].title, /صحيح مسلم/);
});

test('الأسئلة الجاهزة كلها ترجع مواد من الموقع', () => {
  const catalog = buildCatalog({ texts: textsIndex(), audio: audioArchive() });
  const suggestions = [
    'إيه الجديد في المكتبة؟',
    'فين تسجيل مجلس صحيح مسلم؟',
    'فين درس شرح صحيح البخاري؟',
    'مين الدكتور خالد الحارس؟'
  ];
  suggestions.forEach((question) => {
    const found = retrieve(question, catalog, { scope: 'site' });
    assert.ok(found.length >= 1, 'لا نتيجة للسؤال: ' + question);
  });
});

test('التصنيف: الحكم الشرعي لا يذهب للنموذج، والاشتراك والتحية لهما ردّ ثابت', () => {
  assert.equal(classifyQuestion('ما حكم صلاة الجماعة؟'), 'ruling');
  assert.equal(classifyQuestion('هل يجوز التصوير؟'), 'ruling');
  assert.equal(classifyQuestion('عايز فتوى في الطلاق'), 'ruling');
  assert.equal(classifyQuestion('إزاي أشترك في حارس؟'), 'subscription');
  assert.equal(classifyQuestion('الاشتراك بكام؟'), 'subscription');
  assert.equal(classifyQuestion('السلام عليكم'), 'greeting');
  assert.equal(classifyQuestion('فين تسجيل مجلس صحيح مسلم؟'), 'content');
});

test('سؤال حكم: الجملة الثابتة، ولا استدعاء للنموذج، ويُسجَّل للمراجعة', async () => {
  resetCatalogCache();
  let aiCalls = 0;
  const logged = [];
  const env = fakeEnv({
    AI: { run: async () => { aiCalls += 1; return { response: 'لا يجوز' }; } },
    ASSISTANT_LOG: { idFromName: (name) => name, get: () => ({ fetch: async (url, init) => { logged.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, id: 1 })); } }) }
  });
  const data = await payload(await ask(env, { question: 'ما حكم صلاة الجماعة؟' }));
  assert.equal(data.mode, 'ruling');
  assert.equal(data.answer, NOT_FOUND);
  assert.equal(aiCalls, 0, 'الحكم لا يصل للنموذج أصلًا');
  const unanswered = logged.filter((entry) => entry.url.endsWith('/record'));
  assert.equal(unanswered.length, 1);
  assert.equal(unanswered[0].body.reason, 'ruling');
});

test('سؤال الاشتراك: خطة وسعر وصفحة اشتراك، وبلا أي طلب لبيانات كارت', async () => {
  resetCatalogCache();
  const data = await payload(await ask(fakeEnv(), { question: 'إزاي أشترك في حارس؟' }));
  assert.equal(data.mode, 'subscription');
  assert.match(data.answer, /٥ دولارات/);
  assert.match(data.answer, /٥٠ دولارًا/);
  assert.match(data.answer, /مش بياخد بيانات كارت/);
  assert.equal(data.answer, SUBSCRIPTION_ANSWER);
  const urls = data.sources.map((source) => source.url);
  assert.ok(urls.includes('/v3/subscription.html'));
  assert.ok(urls.includes('/v3/refund.html'));
  assert.deepEqual(subscriptionSources().map((source) => source.url), urls);
});

test('سؤال في المحتوى: إجابة من النموذج مع مصادر من الفهرس وحده', async () => {
  resetCatalogCache();
  const env = fakeEnv({
    AI: {
      run: async (model, options) => {
        assert.equal(options.messages.length, 2);
        assert.match(options.messages[0].content, /ممنوع إصدار حكم شرعي/);
        assert.match(options.messages[1].content, /صحيح مسلم/);
        return { response: 'عندنا مجلس صحيح مسلم رقم 41 كامل في المكتبة [1]، وتقدر تسمعه من صفحة المكتبة.' };
      }
    }
  });
  const data = await payload(await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }, { 'cf-connecting-ip': '198.51.100.22' }));
  assert.equal(data.mode, 'content');
  assert.ok(data.sources.length >= 1);
  assert.match(data.sources[0].title, /صحيح مسلم/);
  data.sources.forEach((source) => {
    assert.ok(/^(https:\/\/|\/)/.test(source.url));
  });
});

test('النموذج لو قال «مش عندي» يُسجَّل السؤال ويُعاد الرد الثابت', async () => {
  resetCatalogCache();
  const logged = [];
  const env = fakeEnv({
    AI: { run: async () => ({ response: NOT_FOUND }) },
    ASSISTANT_LOG: { idFromName: (name) => name, get: () => ({ fetch: async (url, init) => { logged.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, id: 1 })); } }) }
  });
  const data = await payload(await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }));
  assert.equal(data.mode, 'notfound');
  assert.equal(data.answer, NOT_FOUND);
  const unanswered = logged.filter((entry) => entry.url.endsWith('/record'));
  assert.equal(unanswered.length, 1);
  assert.equal(unanswered[0].body.reason, 'model_notfound');
});

test('بلا نموذج (أو بعد فشله) المساعد يعرض المواد نفسها ولا يتعطل', async () => {
  resetCatalogCache();
  const data = await payload(await ask(fakeEnv(), { question: 'فين تسجيل مجلس صحيح مسلم؟' }));
  assert.equal(data.mode, 'search');
  assert.match(data.answer, /صحيح مسلم/);
  assert.ok(data.sources.length >= 1);
  assert.equal(data.ai.used, false, 'التشخيص يقول إن النموذج لم يُستخدم');
  assert.equal(data.ai.reason, 'no_binding');

  resetCatalogCache();
  const failing = fakeEnv({ AI: { run: async () => { throw new Error('quota'); } } });
  const afterFailure = await payload(await ask(failing, { question: 'فين تسجيل مجلس صحيح مسلم؟' }));
  assert.equal(afterFailure.mode, 'search');
});

test('سؤال خارج المحتوى: «مش عندي إجابة مؤكدة» وطريق الشيخ، ويُسجَّل', async () => {
  resetCatalogCache();
  const logged = [];
  const env = fakeEnv({
    ASSISTANT_LOG: { idFromName: (name) => name, get: () => ({ fetch: async (url, init) => { logged.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, id: 1 })); } }) }
  });
  const data = await payload(await ask(env, { question: 'عايز أعرف أسعار الذهب النهاردة' }));
  assert.equal(data.mode, 'notfound');
  assert.equal(data.answer, NOT_FOUND);
  assert.equal(data.sources[0].url, '/v3/questions');
  const unanswered = logged.filter((entry) => entry.url.endsWith('/record'));
  assert.equal(unanswered.length, 1);
  assert.equal(unanswered[0].body.reason, 'nomatch');
});

test('حد الاستخدام لكل عنوان IP: الحادي عشر في النافذة يُرفض برسالة عربية', async () => {
  resetCatalogCache();
  const env = fakeEnv();
  for (let i = 0; i < 10; i += 1) {
    const response = await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }, { 'cf-connecting-ip': '198.51.100.9' });
    assert.equal(response.status, 200);
  }
  const blocked = await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }, { 'cf-connecting-ip': '198.51.100.9' });
  assert.equal(blocked.status, 429);
  const body = await blocked.json();
  assert.match(body.error, /عدد الأسئلة كبير/);
  assert.ok(body.retryAfterSeconds > 0);

  const other = await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }, { 'cf-connecting-ip': '198.51.100.10' });
  assert.equal(other.status, 200, 'عنوان آخر له عدّاده');
});

test('حدود الطلب: طلب غير POST، وسؤال قصير، وجسم كبير', async () => {
  const env = fakeEnv();
  const get = await assistantRoute(new Request(ORIGIN + ASK_PATH, { method: 'GET' }), env, globalThis.fetch);
  assert.equal(get.status, 405);

  const short = await ask(env, { question: '؟' });
  assert.equal(short.status, 400);

  const huge = await assistantRoute(new Request(ORIGIN + ASK_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'ا'.repeat(6000) })
  }), env, globalThis.fetch);
  assert.equal(huge.status, 413);

  const other = await assistantRoute(new Request(ORIGIN + '/api/library', { method: 'POST' }), env, globalThis.fetch);
  assert.equal(other, null, 'المسار لا يلتقط غيره');
});

test('تنظيف الإجابة: لا روابط من النموذج، والطول محدود', () => {
  assert.equal(sanitizeAnswer('شوف https://example.com/x و /v3/library كمان'), 'شوف و كمان');
  assert.equal(sanitizeAnswer('  نص   فيه  مسافات  '), 'نص فيه مسافات');
  assert.equal(sanitizeAnswer('ا'.repeat(2000)).length, 250);
});

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?\d[\d\s-]{7,}\d)/;

test('مفيش بريد إلكتروني ولا رقم شخصي في أي رد مكتوب في الكود', () => {
  const replies = [
    SUBSCRIPTION_ANSWER,
    NOT_FOUND,
    greetingAnswer(),
    searchAnswer([{ kind: 'كتاب', title: 'صحيح البخاري', series: 'الحديث', url: '/v3/text-reader.html?book=sahih-bukhari' }]),
    ...SITE_FACTS.map((fact) => fact.title + ' ' + fact.text)
  ];
  replies.forEach((reply) => {
    assert.ok(!EMAIL.test(reply), 'بريد في رد: ' + reply);
    assert.ok(!PHONE.test(reply), 'رقم في رد: ' + reply);
  });
});

test('التواصل في الردود عبر صفحات الموقع فقط، وأي بريد من النموذج يُحذف', () => {
  const contact = SITE_FACTS.find((fact) => fact.id === 'contact');
  assert.ok(contact && contact.url === '/v3/contact.html');
  assert.ok(subscriptionSources().some((source) => source.url === '/v3/subscription.html'));
  const cleaned = sanitizeAnswer('كلمنا على support@example.com أو 01001234567');
  assert.ok(!EMAIL.test(cleaned), cleaned);
  assert.ok(!PHONE.test(cleaned), cleaned);
});

test('داخل التطبيق: ممنوع أي كلام عن الاشتراك أو السعر أو الدفع', async () => {
  resetCatalogCache();
  const app = await payload(await ask(fakeEnv(), { question: 'إزاي أشترك في حارس؟', app: true }));
  assert.equal(app.mode, 'subscription');
  assert.equal(app.answer, APP_NEUTRAL_ANSWER);
  assert.equal(app.sources.length, 0);
  assert.ok(!isPaymentTalk(app.answer), 'رد التطبيق بلا كلام مالي');

  // سؤال محتوى داخل التطبيق: مواد الاشتراك لا تدخل الفهرس أصلًا
  const catalog = buildCatalog({ texts: textsIndex(), audio: audioArchive() });
  const inApp = retrieve('الاشتراك والسعر', catalog, { scope: 'site', app: true });
  assert.ok(inApp.every((item) => !/subscription|refund|terms/.test(item.url)), 'صفحات الدفع مستبعدة');
  const onWeb = retrieve('الاشتراك والسعر', catalog, { scope: 'site' });
  assert.ok(onWeb.some((item) => /subscription/.test(item.url)), 'وعلى الويب تفضل موجودة');

  // وكلام مالي يطلع من النموذج يُستبدل بالجملة المحايدة
  const env = fakeEnv({ AI: { run: async () => ({ response: 'الاشتراك الشهري ٥ دولارات والدفع من صفحة الاشتراك.' }) } });
  const filtered = await payload(await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟', app: true }));
  assert.equal(filtered.answer, APP_NEUTRAL_ANSWER);
  assert.ok(!isPaymentTalk(filtered.answer));
});

test('سطر السجل: الحقول المسموحة فقط، وبلا أي بيانات شخصية', () => {
  const record = askRecord({
    ts: 1765000000000,
    question: '  فين   تسجيل صحيح مسلم؟ ',
    mode: 'content',
    aiUsed: true,
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    sources: 4,
    answerLen: 120,
    // حقول غريبة يجب ألا تُحفظ
    ip: '203.0.113.9',
    userAgent: 'Mozilla/5.0',
    visitorId: 'abc'
  });
  assert.deepEqual(Object.keys(record).sort(), ['aiUsed', 'answerLen', 'mode', 'model', 'question', 'sources', 'ts']);
  assert.equal(record.question, 'فين تسجيل صحيح مسلم؟');
  assert.equal(record.aiUsed, true);
  assert.ok(!JSON.stringify(record).includes('203.0.113.9'));
  assert.equal(askRecord({ question: 'س', mode: 'search', aiUsed: false, model: 'x' }).model, '', 'بلا موديل لما الموديل ما اشتغلش');
});

test('كل رد بيتسجل، ومعاه logId، وزرار «سيء» بيرفع عدّاد السطر', async () => {
  resetCatalogCache();
  const asks = [];
  const bads = [];
  const env = fakeEnv({
    ASSISTANT_LOG: {
      idFromName: (name) => name,
      get: () => ({
        fetch: async (url, init) => {
          const body = JSON.parse(init.body || '{}');
          if (url.endsWith('/ask')) { asks.push(body); return new Response(JSON.stringify({ ok: true, id: asks.length }), { status: 200 }); }
          if (url.endsWith('/ask-bad')) { bads.push(body); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
          return new Response('{}', { status: 200 });
        }
      })
    }
  });
  const data = await payload(await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }));
  assert.equal(data.logId, 1);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].mode, 'search');
  assert.equal(asks[0].question, 'فين تسجيل مجلس صحيح مسلم؟');
  assert.equal(asks[0].aiUsed, false);
  assert.ok(!('ip' in asks[0]) && !('userAgent' in asks[0]));

  const feedback = await assistantRoute(new Request(ORIGIN + FEEDBACK_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.5' },
    body: JSON.stringify({ id: 1 })
  }), env, globalThis.fetch);
  assert.equal(feedback.status, 200);
  assert.deepEqual(bads, [{ id: 1 }], 'التقييم يحمل رقم السطر وحده');

  const rejected = await assistantRoute(new Request(ORIGIN + FEEDBACK_PATH, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'x' })
  }), env, globalThis.fetch);
  assert.equal(rejected.status, 400);
});

test('عبارة ممنوعة في جواب النموذج تُستبدل بعرض المواد بلا صياغة', async () => {
  resetCatalogCache();
  const env = fakeEnv({ AI: { run: async () => ({ response: 'شرح صحيح البخاري من الكتاب المقدس [1].' }) } });
  const data = await payload(await ask(env, { question: 'فين درس شرح صحيح البخاري؟' }, { 'cf-connecting-ip': '198.51.100.21' }));
  assert.equal(data.mode, 'search', 'المواد تُعرض بدل الصياغة');
  assert.equal(data.ai.reason, 'model_banned_phrase');
  assert.ok(!/الكتاب المقدس/.test(data.answer), data.answer);
  assert.ok(data.sources.length >= 1);
  assert.equal(hasBannedPhrase('الإنجيل يقول'), true);
  assert.equal(hasBannedPhrase('صحيح البخاري وشرحه'), false);
});

test('الجواب الطويل يُقص عند ٢٥٠ حرفًا وعند آخر جملة كاملة', async () => {
  resetCatalogCache();
  const long = 'هذا شرح طويل جدًا. '.repeat(40);
  const env = fakeEnv({ AI: { run: async () => ({ response: long }) } });
  const data = await payload(await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }, { 'cf-connecting-ip': '198.51.100.22' }));
  assert.equal(data.mode, 'content');
  assert.ok(data.answer.length <= 250, 'الطول: ' + data.answer.length);
  assert.ok(data.answer.endsWith('.') || data.answer.endsWith('…'));
  assert.equal(clampAnswer('قصير.'), 'قصير.');
  assert.ok(clampAnswer('ا'.repeat(500)).length <= 251);
});

test('الجواب القصير يفضل معاه كل مصادر الفهرس، مش المصدر اللي ذكره النص وحده', async () => {
  resetCatalogCache();
  const env = fakeEnv({ AI: { run: async () => ({ response: 'مجلس صحيح مسلم [1] في قسم المجالس.' }) } });
  const data = await payload(await ask(env, { question: 'فين تسجيل مجلس صحيح مسلم؟' }, { 'cf-connecting-ip': '198.51.100.31' }));
  assert.equal(data.mode, 'content');
  assert.ok(data.answer.length <= 250, 'الطول: ' + data.answer.length);
  assert.ok(!/\[2\]/.test(data.answer), 'النص المولّد ذكر مادة واحدة');
  assert.ok(data.sources.length > 1, 'أكتر من المصدر اللي ذكره النص: ' + data.sources.length);
  assert.ok(data.sources.length >= 3, 'قايمة المواد كاملة مش مصدر واحد');
  data.sources.forEach((source) => {
    assert.ok(source.title && source.url, 'كل مصدر بعنوانه ورابطه');
  });
});

test('رسالة النموذج تحمل قواعد المنع ومواد الفهرس فقط', () => {
  const items = retrieve('صحيح مسلم', buildCatalog({ audio: audioArchive() }), { scope: 'site' });
  const messages = composeMessages('فين تسجيل مجلس صحيح مسلم؟', items);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /المواد/);
  assert.match(messages[0].content, new RegExp(NOT_FOUND.slice(0, 20)));
  assert.match(messages[1].content, /<<</);
  assert.match(messages[1].content, /\[1\]/);
});

test('الفهرس يتجاوز الملفات الناقصة: ملف فشل لا يُسقط المساعد', async () => {
  resetCatalogCache();
  const env = {
    ASSETS: fakeAssets({ '/v3/texts/index.json': textsIndex() }),
    AI: null
  };
  const catalog = await loadCatalog(env, ORIGIN, globalThis.fetch);
  assert.ok(catalog.some((item) => item.title === 'صحيح البخاري'));
  assert.ok(catalog.some((item) => item.kind === 'صفحة'), 'صفحات الموقع تدخل دائمًا');
  assert.ok(SITE_FACTS.every((fact) => fact.url.startsWith('/v3/')), 'كل معلومة عن الموقع لها صفحة');
  assert.ok(questionTokens('فين تسجيل مجلس صحيح مسلم').length >= 2);
});

test('عدّاد الحصة اليومية لو سقط لا يصرف حصة النموذج: الفشل مغلق', async () => {
  const broken = {
    ASSISTANT_LIMITER: { idFromName: () => 'assistant', get: () => ({ fetch: async () => { throw new Error('do down'); } }) }
  };
  assert.equal(await reserveAiCall(broken, '2026-12-21'), 'budget_unavailable');

  const erroring = {
    ASSISTANT_LIMITER: { idFromName: () => 'assistant', get: () => ({ fetch: async () => new Response('no', { status: 503 }) }) }
  };
  assert.equal(await reserveAiCall(erroring, '2026-12-21'), 'budget_unavailable');

  const allowing = {
    ASSISTANT_LIMITER: {
      idFromName: () => 'assistant',
      get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }) })
    }
  };
  assert.equal(await reserveAiCall(allowing, '2026-12-21'), 'ok');

  /* نسخة قارئ بلا عدّاد مربوط: لا حصة تُحسب، والسلوك كما كان. */
  assert.equal(await reserveAiCall({}, '2026-12-21'), 'ok');
});
