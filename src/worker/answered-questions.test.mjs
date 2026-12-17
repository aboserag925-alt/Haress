import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANSWERED_CATEGORIES,
  answeredQuestionsAdminRoute,
  answeredQuestionsRoute,
  normalizeQuotes,
  validateAnsweredQuestion
} from './answered-questions.js';
import { publicApiRoute, questionMessage } from './public-api.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const PUBLIC_ENV = { SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'service-role-key' };
const QUESTION_ENV = {
  ...PUBLIC_ENV,
  DEPLOYMENT_ENV: 'production',
  TELEGRAM_BOT_TOKEN: '123456:bot-token',
  TELEGRAM_QUESTIONS_CHAT_ID: '-1001234567890',
  TURNSTILE_SECRET_KEY: 'turnstile-secret'
};
const ROW_ID = '123e4567-e89b-42d3-a456-426614174000';

function urlParts(target) {
  const parsed = new URL(String(target));
  return { host: parsed.hostname, path: parsed.pathname, search: parsed.searchParams };
}

/* شبكة وهمية: تسجل كل نداء وترد بما يطلبه الاختبار. */
function recorder(options) {
  const opts = options || {};
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    const parts = urlParts(target);
    calls.push({ url: target, init: init || {}, parts });
    if (parts.host === 'challenges.cloudflare.com') {
      return new Response(JSON.stringify({ success: true, action: 'submit_question', hostname: new URL(ORIGIN).hostname }), { status: 200 });
    }
    if (parts.path === '/rest/v1/rpc/consume_question_daily_cap') {
      return new Response(JSON.stringify(true), { status: 200 });
    }
    if (parts.host === 'api.telegram.org') {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 });
    }
    if (opts.fail) return new Response('boom', { status: 500 });
    const rows = opts.rows === undefined ? [] : opts.rows;
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { calls, fetchImpl };
}

function questionRequest(body) {
  return new Request(ORIGIN + '/api/questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', Origin: ORIGIN, 'cf-connecting-ip': '203.0.113.90' },
    body: JSON.stringify(body)
  });
}

function adminAccess(options) {
  const opts = options || {};
  const calls = [];
  return {
    calls,
    async authenticateAdmin() {
      return opts.admin === false ? null : { id: 'admin-user' };
    },
    async service(path, init) {
      calls.push({ path, init: init || {} });
      if (opts.rows !== undefined) return opts.rows;
      return [];
    }
  };
}

function adminRequest(method, path, body) {
  const init = { method, headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: 'Bearer token' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(ORIGIN + path, init);
}

test('the public list asks for published rows only and returns four fields, no asker data', async () => {
  const r = recorder({ rows: [{ id: ROW_ID, question: 'ما حكم صلاة الجماعة؟', answer: 'سنة مؤكدة.', category: 'worship', published_at: '2026-12-12T09:00:00Z', contact: 'leak@example.com', quotes: [{ text: 'حديث', speaker: 'البخاري', book: 'صحيح البخاري', volume: 1, page: 6 }] }] });
  const response = await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions'), PUBLIC_ENV, r.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.deepEqual(body.items, [{
    id: ROW_ID,
    question: 'ما حكم صلاة الجماعة؟',
    answer: 'سنة مؤكدة.',
    category: 'worship',
    publishedAt: '2026-12-12T09:00:00Z',
    quotes: [{ text: 'حديث', speaker: 'البخاري', book: 'صحيح البخاري', volume: 1, page: 6 }]
  }]);
  assert.deepEqual(body.categories, ANSWERED_CATEGORIES);

  const call = r.calls[0];
  assert.equal(call.parts.path, '/rest/v1/answered_questions');
  assert.equal(call.parts.search.get('status'), 'eq.published');
  assert.equal(call.parts.search.get('select'), 'id,question,answer,category,published_at,quotes');
  assert.equal(call.parts.search.get('order'), 'published_at.desc');
  assert.equal(call.init.headers.apikey, 'service-role-key');
  assert.match(response.headers.get('cache-control'), /public/);
});

test('a category filter reaches the query, and an unknown category is refused', async () => {
  const r = recorder({ rows: [] });
  const filtered = await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions?category=creed'), PUBLIC_ENV, r.fetchImpl);
  assert.equal(filtered.status, 200);
  assert.equal(r.calls[0].parts.search.get('category'), 'eq.creed');

  const bad = await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions?category=other'), PUBLIC_ENV, r.fetchImpl);
  assert.equal(bad.status, 400);
  assert.equal(r.calls.length, 1);
});

test('the public route is GET only, stays out of the way without Supabase, and reports a failure', async () => {
  const r = recorder({ rows: [] });
  const post = await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions', { method: 'POST', body: '{}' }), PUBLIC_ENV, r.fetchImpl);
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');

  assert.equal(await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions'), { SUPABASE_URL: SUPABASE }, r.fetchImpl), null);
  assert.equal(await answeredQuestionsRoute(new Request(ORIGIN + '/api/other'), PUBLIC_ENV, r.fetchImpl), null);

  const failing = recorder({ fail: true });
  const broken = await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions'), PUBLIC_ENV, failing.fetchImpl);
  assert.equal(broken.status, 502);
});

test('the validator keeps only known fields and the four categories', () => {
  assert.equal(validateAnsweredQuestion({ question: 'س', answer: 'ج', category: 'worship' }).error, 'نص السؤال يجب أن يكون بين ٥ و١٦٠٠ حرف.');
  assert.equal(validateAnsweredQuestion({ question: 'سؤال كافٍ', answer: 'جواب', category: 'fiqh' }).error, 'التصنيف يجب أن يكون: عبادات أو معاملات أو عقيدة أو أسرة.');
  assert.equal(validateAnsweredQuestion({ question: 'سؤال كافٍ', answer: 'جواب', category: 'creed', email: 'a@b.c' }).error, 'توجد حقول غير معروفة.');
  assert.equal(validateAnsweredQuestion({ question: 'سؤال كافٍ', answer: '   ', category: 'creed' }).error, 'نص الجواب مطلوب وبحد أقصى ٨٠٠٠ حرف.');
  assert.deepEqual(validateAnsweredQuestion({ question: '  سؤال كافٍ  ', answer: ' جواب ', category: 'family', status: 'published' }).value,
    { question: 'سؤال كافٍ', answer: 'جواب', category: 'family', status: 'published' });
});

test('only an admin reads the drafts; a stranger is refused', async () => {
  const denied = adminAccess({ admin: false });
  const response = await answeredQuestionsAdminRoute(adminRequest('GET', '/api/admin/answered-questions'), denied, '/api/admin/answered-questions');
  assert.equal(response.status, 403);
  assert.equal(denied.calls.length, 0);

  const access = adminAccess({ rows: [{ id: ROW_ID, status: 'draft' }] });
  const list = await answeredQuestionsAdminRoute(adminRequest('GET', '/api/admin/answered-questions'), access, '/api/admin/answered-questions');
  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), { items: [{ id: ROW_ID, status: 'draft' }] });
  assert.equal(access.calls[0].path, '/rest/v1/answered_questions?select=id,question,answer,category,status,created_at,updated_at,published_at,quotes&order=created_at.desc&limit=200');
});

test('a new question is saved as a draft unless the admin publishes it', async () => {
  const access = adminAccess({ rows: [{ id: ROW_ID, status: 'draft' }] });
  const created = await answeredQuestionsAdminRoute(
    adminRequest('POST', '/api/admin/answered-questions', { question: 'ما حكم الوتر؟', answer: 'سنة.', category: 'worship' }),
    access,
    '/api/admin/answered-questions'
  );
  assert.equal(created.status, 201);
  const write = access.calls[0];
  assert.equal(write.init.method, 'POST');
  const payload = JSON.parse(write.init.body);
  assert.equal(payload.status, 'draft');
  assert.equal(payload.published_at, null);
  assert.deepEqual(Object.keys(payload).sort(), ['answer', 'category', 'published_at', 'question', 'status']);

  const publishing = adminAccess({ rows: [{ id: ROW_ID, status: 'published' }] });
  await answeredQuestionsAdminRoute(
    adminRequest('POST', '/api/admin/answered-questions', { question: 'ما حكم الوتر؟', answer: 'سنة.', category: 'worship', status: 'published' }),
    publishing,
    '/api/admin/answered-questions'
  );
  const published = JSON.parse(publishing.calls[0].init.body);
  assert.equal(published.status, 'published');
  assert.ok(Date.parse(published.published_at) > 0);
});

test('publishing stamps a date and returning to draft clears it', async () => {
  const access = adminAccess({ rows: [{ id: ROW_ID, status: 'published' }] });
  const path = '/api/admin/answered-questions/' + ROW_ID;
  const publish = await answeredQuestionsAdminRoute(adminRequest('PATCH', path, { status: 'published' }), access, path);
  assert.equal(publish.status, 200);
  const stamped = JSON.parse(access.calls[0].init.body);
  assert.ok(Date.parse(stamped.published_at) > 0);
  assert.ok(access.calls[0].path.startsWith('/rest/v1/answered_questions?id=eq.' + ROW_ID));

  const back = adminAccess({ rows: [{ id: ROW_ID, status: 'draft' }] });
  await answeredQuestionsAdminRoute(adminRequest('PATCH', path, { status: 'draft' }), back, path);
  assert.equal(JSON.parse(back.calls[0].init.body).published_at, null);
});

test('an empty edit, a bad field and a missing row are answered plainly', async () => {
  const path = '/api/admin/answered-questions/' + ROW_ID;
  const access = adminAccess({ rows: [] });
  assert.equal((await answeredQuestionsAdminRoute(adminRequest('PATCH', path, {}), access, path)).status, 400);
  assert.equal((await answeredQuestionsAdminRoute(adminRequest('PATCH', path, { category: 'fiqh' }), access, path)).status, 400);
  assert.equal((await answeredQuestionsAdminRoute(adminRequest('PATCH', path, { answer: 'جواب' }), access, path)).status, 404);
  assert.equal((await answeredQuestionsAdminRoute(adminRequest('PUT', path, {}), access, path)).status, 405);
  assert.equal(await answeredQuestionsAdminRoute(adminRequest('GET', '/api/admin/other'), access, '/api/admin/other'), null);
});

test('deleting a question removes the row and needs no JSON body', async () => {
  const access = adminAccess({ rows: [] });
  const path = '/api/admin/answered-questions/' + ROW_ID;
  const response = await answeredQuestionsAdminRoute(new Request(ORIGIN + path, { method: 'DELETE', headers: { Authorization: 'Bearer token' } }), access, path);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true });
  assert.equal(access.calls[0].init.method, 'DELETE');
});

test('the question form forwards the category and the optional contact to Telegram only', async () => {
  const r = recorder();
  const response = await publicApiRoute(questionRequest({ question: 'ما حكم صلاة الجماعة؟', category: 'worship', contact: 'someone@example.com', turnstileToken: 't' }), QUESTION_ENV, r.fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { telegramSent: true });
  const telegram = r.calls.find((call) => call.parts.host === 'api.telegram.org');
  const text = JSON.parse(telegram.init.body).text;
  assert.match(text, /ما حكم صلاة الجماعة؟/);
  assert.match(text, /التصنيف: عبادات/);
  assert.match(text, /وسيلة التواصل \(اختيارية\): someone@example\.com/);
});

test('a question without a contact still goes through, and a bad one is refused', async () => {
  const r = recorder();
  const plain = await publicApiRoute(questionRequest({ question: 'ما حكم صلاة الجماعة؟', category: 'family', turnstileToken: 't' }), QUESTION_ENV, r.fetchImpl);
  assert.equal(plain.status, 200);
  const text = JSON.parse(r.calls.find((call) => call.parts.host === 'api.telegram.org').init.body).text;
  assert.doesNotMatch(text, /وسيلة التواصل/);

  const unknown = await publicApiRoute(questionRequest({ question: 'ما حكم صلاة الجماعة؟', category: 'fiqh', turnstileToken: 't' }), QUESTION_ENV, r.fetchImpl);
  assert.equal(unknown.status, 400);

  const long = await publicApiRoute(questionRequest({ question: 'ما حكم صلاة الجماعة؟', contact: 'x'.repeat(130), turnstileToken: 't' }), QUESTION_ENV, r.fetchImpl);
  assert.equal(long.status, 400);

  const sent = r.calls.filter((call) => call.parts.host === 'api.telegram.org');
  assert.equal(sent.length, 1);
});

test('the Telegram message never carries a line break smuggled in the contact field', () => {
  assert.equal(questionMessage('سؤال', '', ''), 'سؤال جديد من الموقع:\n\nسؤال');
  assert.equal(questionMessage('سؤال', 'creed', 'a@b.c'), 'سؤال جديد من الموقع:\n\nسؤال\n\nالتصنيف: عقيدة\nوسيلة التواصل (اختيارية): a@b.c');
});

test('الأقوال: شكل واحد، ولا قول بلا نصّ وقائل وكتاب وموضع', () => {
  assert.deepEqual(normalizeQuotes([{ text: ' إنما الأعمال بالنيات ', speaker: 'البخاري', book: 'صحيح البخاري', volume: 1, page: 6 }]).quotes,
    [{ text: 'إنما الأعمال بالنيات', speaker: 'البخاري', book: 'صحيح البخاري', volume: 1, page: 6 }]);
  assert.deepEqual(normalizeQuotes([]).quotes, []);
  assert.deepEqual(normalizeQuotes(undefined).quotes, []);
  assert.equal(normalizeQuotes('نص').error, 'الأقوال يجب أن تكون قائمة.');
  assert.equal(normalizeQuotes([{ text: 'نص', book: 'كتاب', page: 1 }]).error, 'قائل القول مطلوب بحد أقصى ٢٠٠ حرف.');
  assert.equal(normalizeQuotes([{ text: 'نص', speaker: 'س', book: 'ك' }]).error, 'كل قول يحتاج موضعًا: صفحة مطبوعة أو جزءًا في نصّ القارئ.');
  assert.equal(normalizeQuotes([{ text: 'نص', speaker: 'س', book: 'ك', chunk: 2, extra: 1 }]).error, 'توجد حقول غير معروفة في أحد الأقوال.');
  assert.equal(normalizeQuotes([{ text: 'نص', speaker: 'س', book: 'ك', chunk: 2, url: 'https://x.test/a' }]).error, 'رابط الموضع يجب أن يكون مسارًا داخليًا في الموقع.');
  assert.equal(normalizeQuotes([{ text: 'نص', speaker: 'س', book: 'ك', chunk: 2, url: '/v3/text-reader.html?book=x&c=2' }]).quotes[0].url, '/v3/text-reader.html?book=x&c=2');
  assert.equal(normalizeQuotes([{ text: 'نص', speaker: 'س', book: 'ك', page: 'ستة' }]).error, 'أرقام الجزء والصفحة والموضع يجب أن تكون أعدادًا صحيحة موجبة.');
});

test('the validator keeps quotes only when they carry a source and a position', () => {
  const saved = validateAnsweredQuestion({ question: 'سؤال كافٍ', answer: 'جواب', category: 'creed', quotes: [{ text: 'نص', speaker: 'س', book: 'ك', page: 3 }] });
  assert.deepEqual(saved.value.quotes, [{ text: 'نص', speaker: 'س', book: 'ك', page: 3 }]);
  assert.equal(validateAnsweredQuestion({ question: 'سؤال كافٍ', answer: 'جواب', category: 'creed', quotes: [{ text: 'نص', speaker: 'س', book: 'ك' }] }).error,
    'كل قول يحتاج موضعًا: صفحة مطبوعة أو جزءًا في نصّ القارئ.');
});

test('the public list falls back to the old columns before the quotes migration lands', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('quotes')) return new Response('column answered_questions.quotes does not exist', { status: 400 });
    return new Response(JSON.stringify([{ id: ROW_ID, question: 'سؤال كافٍ', answer: 'جواب', category: 'creed', published_at: null }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const response = await answeredQuestionsRoute(new Request(ORIGIN + '/api/answered-questions'), PUBLIC_ENV, fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items[0].quotes, []);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('select=id,question,answer,category,published_at&'));
});
