'use strict';

/**
 * «سؤال اليوم»: بنك أسئلة مكتوبة بجوابها ومصدرها، ويُعرض منها سؤال واحد كل يوم.
 *
 *   GET    /api/daily-question              عام: سؤال اليوم المنشور وحده
 *   GET    /api/admin/daily-questions       المشرف: كل الصفوف، مسودات ومنشورة
 *   POST   /api/admin/daily-questions       المشرف: سؤال جديد (مسودة افتراضيًا)
 *   PATCH  /api/admin/daily-questions/:id   المشرف: تعديل أو نشر أو إرجاع لمسودة
 *   DELETE /api/admin/daily-questions/:id   المشرف: حذف
 *
 * قاعدة الجواب: لا يُكتب جواب في وقت العرض ولا يُولَّد آليًا. كل صف مكتوب ومراجَع،
 * ويبقى مسودة حتى يعتمده المشرف. والقراءة العامة تختار status=eq.published وتطلب
 * أعمدة بأسمائها، فلا يخرج مسودة ولا عمود زائد.
 *
 * الدوران يومي وحتمي: ترتيب الصفوف المنشورة بوقت النشر ثم المعرّف، والفهرس هو رقم
 * اليوم منذ بداية العدّاد، فالسؤال يتغير كل يوم بلا حالة محفوظة في الخادم.
 */

export const DAILY_CATEGORIES = [
  { slug: 'creed', label: 'عقيدة' },
  { slug: 'worship', label: 'عبادات' },
  { slug: 'hadith', label: 'حديث' },
  { slug: 'manners', label: 'أخلاق' },
  { slug: 'family', label: 'أسرة' },
  { slug: 'quran', label: 'قرآن' }
];

const CATEGORY_SLUGS = DAILY_CATEGORIES.map(function (entry) { return entry.slug; });
const STATUSES = ['draft', 'published'];
const PUBLIC_COLUMNS = 'id,question,answer,category,source_label,source_url,published_at';
const ADMIN_COLUMNS = 'id,slug,question,answer,category,source_label,source_url,status,created_at,updated_at,published_at';
const MIN_QUESTION_LENGTH = 8;
const MAX_QUESTION_LENGTH = 400;
const MIN_ANSWER_LENGTH = 8;
const MAX_ANSWER_LENGTH = 4000;
const MAX_SOURCE_LENGTH = 300;
const MAX_BODY_BYTES = 32 * 1024;
const DAY_MS = 86400000;
const UUID = '[0-9a-f-]{36}';
/* المصدر رابط داخلي لكتاب أو درس في الموقع نفسه؛ لا روابط خارجية ولا رموز. */
const SOURCE_URL = /^\/v3\/[A-Za-z0-9/?=&._%#-]*$/;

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

/* تحقق واحد للمشرف: لا حقول غير معروفة، ولا نص فارغ، ولا تصنيف أو رابط خارج المسموح. */
export function validateDailyQuestion(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'بيانات السؤال غير صالحة.' };
  const allowed = ['question', 'answer', 'category', 'source_label', 'source_url', 'status'];
  if (Object.keys(body).some(function (key) { return !allowed.includes(key); })) {
    return { error: 'توجد حقول غير معروفة.' };
  }
  const value = {};
  if (!partial || Object.hasOwn(body, 'question')) {
    if (typeof body.question !== 'string') return { error: 'نص السؤال مطلوب.' };
    const question = body.question.trim();
    if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) {
      return { error: 'نص السؤال يجب أن يكون بين ٨ و٤٠٠ حرف.' };
    }
    value.question = question;
  }
  if (!partial || Object.hasOwn(body, 'answer')) {
    if (typeof body.answer !== 'string') return { error: 'نص الجواب مطلوب.' };
    const answer = body.answer.trim();
    if (answer.length < MIN_ANSWER_LENGTH || answer.length > MAX_ANSWER_LENGTH) {
      return { error: 'نص الجواب يجب أن يكون بين ٨ و٤٠٠٠ حرف.' };
    }
    value.answer = answer;
  }
  if (!partial || Object.hasOwn(body, 'category')) {
    if (typeof body.category !== 'string' || !CATEGORY_SLUGS.includes(body.category)) {
      return { error: 'التصنيف يجب أن يكون أحد: عقيدة، عبادات، حديث، أخلاق، أسرة، قرآن.' };
    }
    value.category = body.category;
  }
  if (!partial || Object.hasOwn(body, 'source_label')) {
    if (typeof body.source_label !== 'string') return { error: 'بيان المصدر مطلوب.' };
    const label = body.source_label.trim();
    if (label.length < 3 || label.length > MAX_SOURCE_LENGTH) {
      return { error: 'بيان المصدر يجب أن يكون بين ٣ و٣٠٠ حرف.' };
    }
    value.source_label = label;
  }
  if (Object.hasOwn(body, 'source_url')) {
    if (body.source_url == null || body.source_url === '') {
      value.source_url = null;
    } else if (typeof body.source_url !== 'string' || !SOURCE_URL.test(body.source_url.trim())) {
      return { error: 'رابط المصدر يجب أن يكون رابطًا داخليًا يبدأ بـ/v3/.' };
    } else {
      value.source_url = body.source_url.trim();
    }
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

/* سؤال اليوم: الصف المنشور الذي يقع عليه رقم اليوم في الترتيب. */
export function pickForDay(rows, now) {
  const list = Array.isArray(rows) ? rows.filter(function (row) { return row && row.id; }) : [];
  if (!list.length) return null;
  const day = Math.floor((Number(now) || Date.now()) / DAY_MS);
  return list[((day % list.length) + list.length) % list.length];
}

function publicItem(row) {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    category: row.category,
    sourceLabel: row.source_label,
    sourceUrl: row.source_url || null,
    publishedAt: row.published_at || null
  };
}

export async function dailyQuestionRoute(request, env, fetchImpl) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.pathname !== '/api/daily-question') return null;
  /* مفتاح واحد يوقف «سؤال اليوم» كله من غير كود: DAILY_QUESTION_ENABLED=false في متغيّرات
     العامل، فترجع الصفحة بلا سؤال ويختفي الكارت. الافتراضي (أي قيمة غير false) مفعّل. */
  if (String((env && env.DAILY_QUESTION_ENABLED) || '').trim().toLowerCase() === 'false') {
    return jsonResponse(200, { item: null, categories: DAILY_CATEGORIES, disabled: true });
  }
  const config = supabaseConfig(env);
  if (!config) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET, HEAD' });
  }
  const query = '/rest/v1/daily_questions?select=' + PUBLIC_COLUMNS +
    '&status=eq.published&order=published_at.asc,id.asc&limit=366';
  let rows;
  try {
    const response = await fetchImpl(config.origin + query, {
      headers: {
        apikey: config.serviceKey,
        Authorization: 'Bearer ' + config.serviceKey,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return jsonResponse(502, { error: 'تعذر تحميل سؤال اليوم الآن.' });
    rows = await response.json();
  } catch {
    return jsonResponse(502, { error: 'تعذر تحميل سؤال اليوم الآن.' });
  }
  const item = pickForDay(Array.isArray(rows) ? rows : [], Date.now());
  return jsonResponse(200, {
    item: item ? publicItem(item) : null,
    categories: DAILY_CATEGORIES
  }, { 'Cache-Control': 'public, max-age=300, s-maxage=1800' });
}

function slugFrom(body) {
  const explicit = cleanValue(body && body.slug);
  if (/^[a-z0-9-]{3,60}$/.test(explicit)) return explicit;
  const random = Math.random().toString(16).slice(2, 10);
  return 'q-' + random;
}

/* مسارات اللوحة: تتطلب جلسة مشرف، وتعمل على مفتاح الخدمة من الخادم فقط. */
export async function dailyQuestionAdminRoute(request, access, pathname) {
  const listPath = pathname === '/api/admin/daily-questions';
  const idMatch = pathname.match(new RegExp('^/api/admin/daily-questions/(' + UUID + ')$', 'i'));
  if (!listPath && !idMatch) return null;
  const method = request.method;
  const allowed = listPath ? ['GET', 'POST'] : ['PATCH', 'DELETE'];
  if (!allowed.includes(method)) {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: allowed.join(', ') });
  }
  const user = await access.authenticateAdmin(request);
  if (!user) return jsonResponse(403, { error: 'هذه العملية متاحة للمشرفين فقط.' });

  if (listPath && method === 'GET') {
    const rows = await access.service('/rest/v1/daily_questions?select=' + ADMIN_COLUMNS + '&order=created_at.desc&limit=400');
    return jsonResponse(200, { items: Array.isArray(rows) ? rows : [] });
  }

  if (listPath && method === 'POST') {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
      return jsonResponse(415, { error: 'أرسل السؤال بصيغة JSON.' });
    }
    const parsed = await readJsonBody(request);
    if (parsed.error === 413) return jsonResponse(413, { error: 'حجم الطلب أكبر من المسموح.' });
    if (parsed.error) return jsonResponse(400, { error: 'صيغة الطلب غير صالحة.' });
    const checked = validateDailyQuestion(parsed.body, false);
    if (checked.error) return jsonResponse(400, { error: checked.error });
    const row = { ...checked.value, status: checked.value.status || 'draft', slug: slugFrom(parsed.body) };
    row.published_at = row.status === 'published' ? new Date().toISOString() : null;
    const rows = await access.service('/rest/v1/daily_questions?select=' + ADMIN_COLUMNS, {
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
    await access.service('/rest/v1/daily_questions?id=eq.' + id, { method: 'DELETE' });
    return jsonResponse(200, { deleted: true });
  }

  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    return jsonResponse(415, { error: 'أرسل التعديل بصيغة JSON.' });
  }
  const parsed = await readJsonBody(request);
  if (parsed.error === 413) return jsonResponse(413, { error: 'حجم الطلب أكبر من المسموح.' });
  if (parsed.error) return jsonResponse(400, { error: 'صيغة الطلب غير صالحة.' });
  const checked = validateDailyQuestion(parsed.body, true);
  if (checked.error) return jsonResponse(400, { error: checked.error });
  if (!Object.keys(checked.value).length) return jsonResponse(400, { error: 'لا يوجد ما يُعدّل.' });

  const patch = { ...checked.value, updated_at: new Date().toISOString() };
  if (patch.status === 'published') patch.published_at = new Date().toISOString();
  if (patch.status === 'draft') patch.published_at = null;
  const rows = await access.service('/rest/v1/daily_questions?id=eq.' + id + '&select=' + ADMIN_COLUMNS, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(patch)
  });
  const item = Array.isArray(rows) ? rows[0] || null : null;
  if (!item) return jsonResponse(404, { error: 'السؤال غير موجود.' });
  return jsonResponse(200, { item });
}
