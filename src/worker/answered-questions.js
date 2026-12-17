'use strict';

/**
 * «الأسئلة والأجوبة»: ما يجيب عنه الفريق وينشره، وما يكتبه المشرف من اللوحة.
 *
 *   GET    /api/answered-questions          عام: الأسئلة المنشورة فقط، بأربعة حقول
 *   GET    /api/admin/answered-questions    المشرف: كل الصفوف، مسودات ومنشورة
 *   POST   /api/admin/answered-questions    المشرف: سؤال جديد (مسودة افتراضيًا)
 *   PATCH  /api/admin/answered-questions/:id المشرف: تعديل أو نشر أو إرجاع لمسودة
 *   DELETE /api/admin/answered-questions/:id المشرف: حذف
 *
 * قاعدة البيانات لا تحمل أي بيانات عن السائل (انظر الـmigration)، والقراءة العامة
 * تطلب status=eq.published وتختار أربعة أعمدة بأسمائها، فلا يخرج مسودة ولا عمود زائد
 * حتى لو أضاف أحد عمودًا للجدول بعد اليوم.
 */

export const ANSWERED_CATEGORIES = [
  { slug: 'worship', label: 'عبادات' },
  { slug: 'transactions', label: 'معاملات' },
  { slug: 'creed', label: 'عقيدة' },
  { slug: 'family', label: 'أسرة' }
];

const CATEGORY_SLUGS = ANSWERED_CATEGORIES.map(function (entry) { return entry.slug; });
const STATUSES = ['draft', 'published'];
const PUBLIC_COLUMNS = 'id,question,answer,category,published_at,quotes';
/* قبل تطبيق migration الأقوال: تُقرأ الأسئلة بلا عمود quotes بدل أن يفشل الطلب كله. */
const PUBLIC_COLUMNS_LEGACY = 'id,question,answer,category,published_at';
const ADMIN_COLUMNS = 'id,question,answer,category,status,created_at,updated_at,published_at,quotes';
const MIN_QUESTION_LENGTH = 5;
const MAX_QUESTION_LENGTH = 1600;
const MAX_ANSWER_LENGTH = 8000;
const MAX_BODY_BYTES = 32 * 1024;
const PUBLIC_LIMIT = 100;
const UUID = '[0-9a-f-]{36}';

function jsonResponse(status, payload, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(extraHeaders || {})
    }
  });
}

/* «الموقف»: قولٌ لا يُقبل إلا بنصٍّ حرفيّ وقائلٍ وكتابٍ وموضع (صفحة مطبوعة أو جزء نصّي).
   لا يُولَّد نصّ، ولا تُنسب عبارة لعالِم بلا موضعها: الناقص يُرفض عند الحفظ. */
const QUOTE_KEYS = ['text', 'speaker', 'book', 'volume', 'page', 'chunk', 'offset', 'url'];
const MAX_QUOTES = 20;
const MAX_QUOTE_TEXT = 1200;
const MAX_QUOTE_SPEAKER = 200;
const MAX_QUOTE_BOOK = 300;

export function normalizeQuotes(value) {
  if (value === undefined || value === null) return { quotes: [] };
  if (!Array.isArray(value)) return { error: 'الأقوال يجب أن تكون قائمة.' };
  if (value.length > MAX_QUOTES) return { error: 'أقصى عدد للأقوال في الجواب الواحد ٢٠ قولًا.' };
  const quotes = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'كل قول يجب أن يكون كائنًا بحقول معروفة.' };
    if (Object.keys(raw).some(function (key) { return !QUOTE_KEYS.includes(key); })) {
      return { error: 'توجد حقول غير معروفة في أحد الأقوال.' };
    }
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    const speaker = typeof raw.speaker === 'string' ? raw.speaker.trim() : '';
    const book = typeof raw.book === 'string' ? raw.book.trim() : '';
    if (!text || text.length > MAX_QUOTE_TEXT) return { error: 'نصّ القول مطلوب وبحد أقصى ١٢٠٠ حرف.' };
    if (!speaker || speaker.length > MAX_QUOTE_SPEAKER) return { error: 'قائل القول مطلوب بحد أقصى ٢٠٠ حرف.' };
    if (!book || book.length > MAX_QUOTE_BOOK) return { error: 'كتاب القول مطلوب بحد أقصى ٣٠٠ حرف.' };
    const quote = { text: text, speaker: speaker, book: book };
    for (const key of ['volume', 'page', 'chunk', 'offset']) {
      if (!Object.hasOwn(raw, key) || raw[key] === '' || raw[key] === null) continue;
      const number = Number(raw[key]);
      if (!Number.isInteger(number) || number < 0) {
        return { error: 'أرقام الجزء والصفحة والموضع يجب أن تكون أعدادًا صحيحة موجبة.' };
      }
      quote[key] = number;
    }
    if (Object.hasOwn(raw, 'url')) {
      const url = typeof raw.url === 'string' ? raw.url.trim() : '';
      if (url && !/^\/(?!\/)[A-Za-z0-9\-._~%/?#=&]*$/.test(url)) {
        return { error: 'رابط الموضع يجب أن يكون مسارًا داخليًا في الموقع.' };
      }
      if (url) quote.url = url;
    }
    if (!(Number(quote.page) > 0) && !(Number(quote.chunk) > 0)) {
      return { error: 'كل قول يحتاج موضعًا: صفحة مطبوعة أو جزءًا في نصّ القارئ.' };
    }
    quotes.push(quote);
  }
  return { quotes: quotes };
}

function cleanValue(value) {
  return String(value == null ? '' : value).replace(/[\uFEFF\u200B\s]/g, '');
}

/* مشروع Supabase نفسه فقط: أصل واحد بلا مسار ولا استعلام، ومفتاح خدمة موجود. */
export function supabaseConfig(env) {
  const rawUrl = cleanValue(env && env.SUPABASE_URL).replace(/\/+$/, '');
  const serviceKey = cleanValue(env && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!rawUrl || !serviceKey) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
  return { origin: parsed.origin, serviceKey };
}

/* تحقق واحد للمشرف: لا حقول غير معروفة، ولا نص فارغ، ولا تصنيف خارج الأربعة. */
export function validateAnsweredQuestion(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'بيانات السؤال غير صالحة.' };
  const allowed = ['question', 'answer', 'category', 'status', 'quotes'];
  if (Object.keys(body).some(function (key) { return !allowed.includes(key); })) {
    return { error: 'توجد حقول غير معروفة.' };
  }
  const value = {};
  if (!partial || Object.hasOwn(body, 'question')) {
    if (typeof body.question !== 'string') return { error: 'نص السؤال مطلوب.' };
    const question = body.question.trim();
    if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) {
      return { error: 'نص السؤال يجب أن يكون بين ٥ و١٦٠٠ حرف.' };
    }
    value.question = question;
  }
  if (!partial || Object.hasOwn(body, 'answer')) {
    if (typeof body.answer !== 'string') return { error: 'نص الجواب مطلوب.' };
    const answer = body.answer.trim();
    if (answer.length < 1 || answer.length > MAX_ANSWER_LENGTH) {
      return { error: 'نص الجواب مطلوب وبحد أقصى ٨٠٠٠ حرف.' };
    }
    value.answer = answer;
  }
  if (!partial || Object.hasOwn(body, 'category')) {
    if (typeof body.category !== 'string' || !CATEGORY_SLUGS.includes(body.category)) {
      return { error: 'التصنيف يجب أن يكون: عبادات أو معاملات أو عقيدة أو أسرة.' };
    }
    value.category = body.category;
  }
  if (Object.hasOwn(body, 'quotes')) {
    const checked = normalizeQuotes(body.quotes);
    if (checked.error) return { error: checked.error };
    value.quotes = checked.quotes;
  }
  if (Object.hasOwn(body, 'status')) {
    if (typeof body.status !== 'string' || !STATUSES.includes(body.status)) {
      return { error: 'حالة النشر يجب أن تكون مسودة أو منشورًا.' };
    }
    value.status = body.status;
  }
  return { value };
}

async function readJsonBody(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) return { error: 413 };
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: 400 };
  }
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return { error: 413 };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: 400 };
  }
}

/* GET عام: الأسئلة المنشورة فقط، وبلا أي بيانات سائل. */
export async function answeredQuestionsRoute(request, env, fetchImpl) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.pathname !== '/api/answered-questions') return null;
  const config = supabaseConfig(env);
  if (!config) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET, HEAD' });
  }
  const category = (url.searchParams.get('category') || '').trim();
  if (category && !CATEGORY_SLUGS.includes(category)) {
    return jsonResponse(400, { error: 'التصنيف المطلوب غير معروف.' });
  }
  const filters = '&status=eq.published' + (category ? '&category=eq.' + encodeURIComponent(category) : '') +
    '&order=published_at.desc&limit=' + PUBLIC_LIMIT;
  const fetchRows = (columns) => fetchImpl(config.origin + '/rest/v1/answered_questions?select=' + columns + filters, {
    headers: {
      apikey: config.serviceKey,
      Authorization: 'Bearer ' + config.serviceKey,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(10000)
  });
  let items;
  try {
    let response = await fetchRows(PUBLIC_COLUMNS);
    /* عمود quotes يصل مع الـmigration؛ لو لم يُطبَّق بعد تُقرأ الأسئلة بلا أقوال. */
    if (!response.ok) response = await fetchRows(PUBLIC_COLUMNS_LEGACY);
    if (!response.ok) return jsonResponse(502, { error: 'تعذر تحميل الأسئلة والأجوبة الآن.' });
    items = await response.json();
  } catch {
    return jsonResponse(502, { error: 'تعذر تحميل الأسئلة والأجوبة الآن.' });
  }
  const rows = Array.isArray(items) ? items : [];
  return jsonResponse(200, {
    items: rows.map(function (row) {
      return {
        id: row.id,
        question: row.question,
        answer: row.answer,
        category: row.category,
        publishedAt: row.published_at || null,
        quotes: normalizeQuotes(row.quotes).quotes || []
      };
    }),
    categories: ANSWERED_CATEGORIES
  }, { 'Cache-Control': 'public, max-age=60, s-maxage=300' });
}

/* مسارات اللوحة: تتطلب جلسة مشرف، وتعمل على مفتاح الخدمة من الخادم فقط. */
export async function answeredQuestionsAdminRoute(request, access, pathname) {
  const listPath = pathname === '/api/admin/answered-questions';
  const idMatch = pathname.match(new RegExp('^/api/admin/answered-questions/(' + UUID + ')$', 'i'));
  if (!listPath && !idMatch) return null;
  const method = request.method;
  const allowed = listPath ? ['GET', 'POST'] : ['PATCH', 'DELETE'];
  if (!allowed.includes(method)) {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: allowed.join(', ') });
  }
  const user = await access.authenticateAdmin(request);
  if (!user) return jsonResponse(403, { error: 'هذه العملية متاحة للمشرفين فقط.' });

  if (listPath && method === 'GET') {
    const rows = await access.service('/rest/v1/answered_questions?select=' + ADMIN_COLUMNS + '&order=created_at.desc&limit=200');
    return jsonResponse(200, { items: Array.isArray(rows) ? rows : [] });
  }

  if (listPath && method === 'POST') {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
      return jsonResponse(415, { error: 'أرسل السؤال بصيغة JSON.' });
    }
    const parsed = await readJsonBody(request);
    if (parsed.error === 413) return jsonResponse(413, { error: 'حجم الطلب أكبر من المسموح.' });
    if (parsed.error) return jsonResponse(400, { error: 'صيغة الطلب غير صالحة.' });
    const checked = validateAnsweredQuestion(parsed.body, false);
    if (checked.error) return jsonResponse(400, { error: checked.error });
    const row = { ...checked.value, status: checked.value.status || 'draft' };
    row.published_at = row.status === 'published' ? new Date().toISOString() : null;
    const rows = await access.service('/rest/v1/answered_questions?select=' + ADMIN_COLUMNS, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(row)
    });
    const item = Array.isArray(rows) ? rows[0] || null : null;
    if (!item) return jsonResponse(502, { error: 'تعذر حفظ السؤال الآن.' });
    return jsonResponse(201, { item });
  }

  const id = encodeURIComponent(idMatch[1]);
  if (method === 'DELETE') {
    await access.service('/rest/v1/answered_questions?id=eq.' + id, { method: 'DELETE' });
    return jsonResponse(200, { deleted: true });
  }

  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    return jsonResponse(415, { error: 'أرسل التعديل بصيغة JSON.' });
  }
  const parsed = await readJsonBody(request);
  if (parsed.error === 413) return jsonResponse(413, { error: 'حجم الطلب أكبر من المسموح.' });
  if (parsed.error) return jsonResponse(400, { error: 'صيغة الطلب غير صالحة.' });
  const checked = validateAnsweredQuestion(parsed.body, true);
  if (checked.error) return jsonResponse(400, { error: checked.error });
  if (!Object.keys(checked.value).length) return jsonResponse(400, { error: 'لا يوجد ما يُعدّل.' });

  const patch = { ...checked.value, updated_at: new Date().toISOString() };
  if (patch.status === 'published') patch.published_at = new Date().toISOString();
  if (patch.status === 'draft') patch.published_at = null;
  const rows = await access.service('/rest/v1/answered_questions?id=eq.' + id + '&select=' + ADMIN_COLUMNS, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(patch)
  });
  const item = Array.isArray(rows) ? rows[0] || null : null;
  if (!item) return jsonResponse(404, { error: 'السؤال غير موجود.' });
  return jsonResponse(200, { item });
}
