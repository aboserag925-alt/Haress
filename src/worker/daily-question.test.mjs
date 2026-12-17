import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_CATEGORIES,
  dailyQuestionAdminRoute,
  dailyQuestionRoute,
  pickForDay,
  validateDailyQuestion
} from './daily-question.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ENV = { SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'service-role-key' };
const ROW_ID = '123e4567-e89b-42d3-a456-426614174000';
const DAY_MS = 86400000;

function recorder(options) {
  const opts = options || {};
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    const parsed = new URL(target);
    calls.push({ url: target, path: parsed.pathname, search: parsed.searchParams, init: init || {} });
    if (opts.fail) return new Response('boom', { status: 500 });
    const rows = opts.rows === undefined ? [] : opts.rows;
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { calls, fetchImpl };
}

function publicRequest(method) {
  return new Request(ORIGIN + '/api/daily-question', { method: method || 'GET' });
}

function adminAccess(options) {
  const opts = options || {};
  const calls = [];
  return {
    calls,
    authenticateAdmin: async () => (opts.admin === false ? null : { id: 'admin-1' }),
    service: async (path, init) => {
      calls.push({ path, init: init || {} });
      if (opts.failService) throw new Error('down');
      return opts.serviceResult === undefined ? [] : opts.serviceResult;
    }
  };
}

const published = [
  { id: 'a', question: 'سؤال أ', answer: 'جواب أ', category: 'creed', source_label: 'كتاب أ', source_url: '/v3/text-reader?book=a&c=1', published_at: '2026-12-01T00:00:00Z' },
  { id: 'b', question: 'سؤال ب', answer: 'جواب ب', category: 'hadith', source_label: 'كتاب ب', source_url: null, published_at: '2026-12-02T00:00:00Z' },
  { id: 'c', question: 'سؤال ج', answer: 'جواب ج', category: 'worship', source_label: 'كتاب ج', source_url: null, published_at: '2026-12-03T00:00:00Z' }
];

test('سؤال اليوم يقرأ المنشور وحده ويطلب أربعة حقول بأسمائها', async () => {
  const { calls, fetchImpl } = recorder({ rows: published });
  const response = await dailyQuestionRoute(publicRequest(), ENV, fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.item && body.item.id, 'a published question comes back');
  assert.deepEqual(Object.keys(body.item).sort(), ['answer', 'category', 'id', 'publishedAt', 'question', 'sourceLabel', 'sourceUrl']);
  assert.equal(body.categories.length, DAILY_CATEGORIES.length);
  const query = calls[0].search;
  assert.equal(query.get('status'), 'eq.published', 'drafts are never read by the public route');
  assert.match(query.get('select'), /source_label/);
  assert.equal(response.headers.get('Cache-Control').includes('max-age'), true);
});

test('سؤال اليوم يتغير كل يوم بترتيب ثابت، ويعود لأوله بعد آخر سؤال', () => {
  const day = 20000;
  assert.equal(pickForDay(published, day * DAY_MS).id, published[day % 3].id);
  assert.equal(pickForDay(published, (day + 1) * DAY_MS).id, published[(day + 1) % 3].id);
  assert.equal(pickForDay(published, (day + 3) * DAY_MS).id, published[day % 3].id);
  assert.equal(pickForDay([], Date.now()), null);
  assert.equal(pickForDay(null, Date.now()), null);
});

test('بنك فارغ: لا سؤال ولا خطأ، فالواجهة تعرف أن تخفي الكارت', async () => {
  const { fetchImpl } = recorder({ rows: [] });
  const response = await dailyQuestionRoute(publicRequest(), ENV, fetchImpl);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).item, null);
});

test('فشل القراءة من قاعدة البيانات يُعلن ولا يُخفي', async () => {
  const { fetchImpl } = recorder({ fail: true });
  const response = await dailyQuestionRoute(publicRequest(), ENV, fetchImpl);
  assert.equal(response.status, 502);
});

test('مفتاح واحد يوقف سؤال اليوم بلا كود', async () => {
  const { fetchImpl } = recorder({ rows: published });
  const off = await dailyQuestionRoute(publicRequest(), { ...ENV, DAILY_QUESTION_ENABLED: 'false' }, fetchImpl);
  assert.equal(off.status, 200);
  const body = await off.json();
  assert.equal(body.item, null);
  assert.equal(body.disabled, true);
  const on = await dailyQuestionRoute(publicRequest(), { ...ENV, DAILY_QUESTION_ENABLED: 'true' }, fetchImpl);
  assert.equal((await on.json()).disabled, undefined);
});

test('الطريقة غير المدعومة والنقص في الإعدادات', async () => {
  const { fetchImpl } = recorder({ rows: published });
  assert.equal((await dailyQuestionRoute(publicRequest('POST'), ENV, fetchImpl)).status, 405);
  assert.equal(await dailyQuestionRoute(publicRequest(), {}, fetchImpl), null);
});

test('تحقق المشرف: السؤال والجواب والتصنيف والمصدر', () => {
  assert.match(validateDailyQuestion({}, false).error, /نص السؤال/);
  assert.match(validateDailyQuestion({ question: 'سؤال قصير جدًا', answer: 'جواب صالح هنا', category: 'creed' }, false).error, /المصدر/);
  assert.match(validateDailyQuestion({ question: 'سؤال صالح للاختبار', answer: 'جواب صالح هنا', category: 'unknown', source_label: 'كتاب' }, false).error, /التصنيف/);
  assert.match(validateDailyQuestion({ question: 'سؤال صالح للاختبار', answer: 'جواب صالح هنا', category: 'creed', source_label: 'كتاب', source_url: 'https://example.com' }, false).error, /داخلي/);
  assert.match(validateDailyQuestion({ question: 'سؤال صالح للاختبار', answer: 'جواب صالح هنا', category: 'creed', source_label: 'كتاب', extra: 1 }, false).error, /غير معروفة/);
  const ok = validateDailyQuestion({ question: 'سؤال صالح للاختبار', answer: 'جواب صالح هنا', category: 'creed', source_label: 'صحيح البخاري (ج١/ص٦)' }, false);
  assert.equal(ok.error, undefined);
  assert.equal(ok.value.status, undefined, 'الحالة تُضبط في المسار لا في القيمة');
  const partial = validateDailyQuestion({ status: 'published' }, true);
  assert.deepEqual(partial.value, { status: 'published' });
});

test('مسارات اللوحة: مشرف فقط، وكل صف يُحفظ مسودة افتراضيًا', async () => {
  const denied = await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/admin/daily-questions'), adminAccess({ admin: false }), '/api/admin/daily-questions');
  assert.equal(denied.status, 403);

  const access = adminAccess({ serviceResult: [{ id: ROW_ID, status: 'draft' }] });
  const created = await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/admin/daily-questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'سؤال صالح للاختبار', answer: 'جواب صالح هنا', category: 'creed', source_label: 'صحيح البخاري (ج١/ص٦)' })
  }), access, '/api/admin/daily-questions');
  assert.equal(created.status, 201);
  const posted = JSON.parse(access.calls[0].init.body);
  assert.equal(posted.status, 'draft', 'a new row is never published by default');
  assert.equal(posted.published_at, null);
  assert.match(posted.slug, /^q-[a-f0-9]+$/);
});

test('مسارات اللوحة: النشر يضبط تاريخ النشر، والمسودة تمحوه، والطريقة الخاطئة تُرفض', async () => {
  const access = adminAccess({ serviceResult: [{ id: ROW_ID, status: 'published' }] });
  const patched = await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/admin/daily-questions/' + ROW_ID, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'published' })
  }), access, '/api/admin/daily-questions/' + ROW_ID);
  assert.equal(patched.status, 200);
  const patch = JSON.parse(access.calls[0].init.body);
  assert.equal(patch.status, 'published');
  assert.ok(patch.published_at, 'publishing stamps the date');

  const draftAccess = adminAccess({ serviceResult: [{ id: ROW_ID, status: 'draft' }] });
  await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/admin/daily-questions/' + ROW_ID, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'draft' })
  }), draftAccess, '/api/admin/daily-questions/' + ROW_ID);
  assert.equal(JSON.parse(draftAccess.calls[0].init.body).published_at, null);

  const wrong = await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/admin/daily-questions/' + ROW_ID, { method: 'POST' }), adminAccess({}), '/api/admin/daily-questions/' + ROW_ID);
  assert.equal(wrong.status, 405);

  const notMine = await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/answered-questions'), adminAccess({}), '/api/answered-questions');
  assert.equal(notMine, null, 'other routes are left alone');
});

test('حذف سؤال من اللوحة', async () => {
  const access = adminAccess({ serviceResult: null });
  const response = await dailyQuestionAdminRoute(new Request(ORIGIN + '/api/admin/daily-questions/' + ROW_ID, { method: 'DELETE' }), access, '/api/admin/daily-questions/' + ROW_ID);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).deleted, true);
  assert.match(access.calls[0].path, /id=eq\./);
});
