'use strict';

/**
 * Public API routes served natively by the Cloudflare Worker.
 *
 * These three routes used to run on the Railway Node service (server/index.js):
 *   GET  /api/library             قائمة المكتبة المعتمدة (مانيفست Supabase Storage)
 *   GET  /api/library/files/:id   بايتات ملف معتمد مع دعم Range (كائن Supabase Storage)
 *   POST /api/questions           سؤال زائر -> Telegram مع Turnstile وحد يومي مشترك
 *
 * كل دالة مسار ترجع null عندما لا تنطبق، فينتهي الطلب في index.js بـ 404 عربي؛
 * لا يوجد وكيل خارجي. لا تُطبع أي أسرار ولا تُعاد في أي استجابة.
 */

import { ANSWERED_CATEGORIES } from './answered-questions.js';
import { CATEGORY_PREFIX, CONTACT_PREFIX, QUESTION_HEADER } from './question-replies.js';

const SUPABASE_BUCKET = 'haress-media';
const LIBRARY_MANIFEST_KEY = 'library/media-index.json';
const LIBRARY_MANIFEST_MAX_AGE_SECONDS = 60;
const LIBRARY_CACHE_SECONDS = 120;

const CATEGORY_NAMES = {
  audio: 'صوتيات',
  video: 'فيديو',
  books: 'كتب',
  images: 'صور',
  other: 'مواد أخرى'
};

const KIND_DIRECTORIES = {
  audio: 'audio',
  video: 'video',
  document: 'books',
  books: 'books',
  image: 'images',
  images: 'images',
  other: 'other'
};

const LIBRARY_EXTENSIONS = new Set([
  '.aac', '.epub', '.flac', '.jpeg', '.jpg', '.m4a', '.m4v', '.mp3', '.mp4', '.oga',
  '.ogg', '.opus', '.pdf', '.png', '.txt', '.wav', '.webm', '.webp'
]);

const MIN_QUESTION_LENGTH = 5;
const MAX_QUESTION_LENGTH = 1600;
/* وسيلة تواصل اختيارية مع السؤال: بريد أو حساب تيليجرام، تُرسل إلى مجموعة الفريق وحدها. */
const MAX_CONTACT_LENGTH = 120;
const CATEGORY_LABELS = new Map(ANSWERED_CATEGORIES.map(function (entry) { return [entry.slug, entry.label]; }));
const MAX_BODY_BYTES = 16 * 1024;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 5;
const DEFAULT_QUESTIONS_DAILY_CAP = 200;
const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_ONLY = new RegExp('^' + UUID_PATTERN + '$', 'i');
const LIBRARY_FILE_PATH = new RegExp('^/api/library/files/(' + UUID_PATTERN + ')$', 'i');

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

function storageConfig(env) {
  const rawUrl = cleanValue(env && env.SUPABASE_URL).replace(/\/+$/, '');
  const serviceKey = cleanValue(env && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!rawUrl || !serviceKey) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  // A storage credential is only ever sent to the project origin itself.
  if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
  const bucket = cleanValue(env && env.SUPABASE_STORAGE_BUCKET) || SUPABASE_BUCKET;
  return { origin: parsed.origin, serviceKey, bucket: /^[A-Za-z0-9._-]{1,80}$/.test(bucket) ? bucket : SUPABASE_BUCKET };
}

function extensionOf(fileName) {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

export function buildObjectKey(kind, id, fileName) {
  const name = String(fileName || 'file')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, '');
  const safe = (!name || name === '.' || name === '..') ? 'file' : name;
  return 'library/' + (KIND_DIRECTORIES[kind] || 'other') + '/' + id + '/' + safe;
}

export function isValidManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      !Array.isArray(manifest.items) ||
      (manifest.offset !== null && manifest.offset !== undefined &&
        (!Number.isSafeInteger(manifest.offset) || manifest.offset < 0))) {
    return false;
  }
  const statuses = new Set(['pending', 'approved', 'rejected', 'removed']);
  const kinds = new Set(['audio', 'video', 'document', 'image']);
  const categories = new Set(Object.keys(CATEGORY_NAMES));
  return manifest.items.every(function (item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    if (!UUID_ONLY.test(item.id || '')) return false;
    if (typeof item.storedName !== 'string') return false;
    const extension = extensionOf(item.storedName);
    if (item.storedName !== item.id + extension || !LIBRARY_EXTENSIONS.has(extension)) return false;
    if (typeof item.fileName !== 'string' || item.fileName.length === 0) return false;
    if (typeof item.fileUniqueId !== 'string' || item.fileUniqueId.length === 0) return false;
    if (typeof item.mimeType !== 'string' || item.mimeType.length === 0) return false;
    if (!kinds.has(item.kind) || !categories.has(item.category)) return false;
    if (typeof item.title !== 'string' || item.title.length === 0) return false;
    if (!statuses.has(item.status)) return false;
    if (typeof item.uploadedAt !== 'string' || !Number.isFinite(Date.parse(item.uploadedAt))) return false;
    if (item.objectKey === undefined || item.objectKey === null) return true;
    if (typeof item.objectKey !== 'string') return false;
    if (item.objectKey === buildObjectKey(item.kind, item.id, item.fileName)) return true;
    return (item.kind === 'document' || item.kind === 'image') &&
      item.objectKey === buildObjectKey('other', item.id, item.fileName);
  });
}

export function publicLibraryItems(manifest) {
  return manifest.items
    .filter(function (item) { return item.status === 'approved'; })
    .sort(function (left, right) { return String(right.uploadedAt).localeCompare(String(left.uploadedAt)); })
    .map(function (item) {
      return {
        id: item.id,
        title: item.title,
        category: item.category,
        categoryName: CATEGORY_NAMES[item.category] || CATEGORY_NAMES.other,
        kind: item.kind,
        mimeType: item.mimeType,
        fileName: item.fileName,
        uploadedAt: item.uploadedAt,
        url: '/api/library/files/' + item.id
      };
    });
}

// عنصر واحد من المكتبة العامة بمعرّفه: تستخدمه صفحة الدرس لكتابة بطاقة المشاركة.
// يعيد null عندما لا يوجد، ويرفع الخطأ عندما يتعذر قراءة المانيفست (ليفرّق المتصل بين
// «غير موجود» و«تعذر التحقق»).
export async function publicLibraryItem(request, env, fetchImpl, id) {
  if (!UUID_ONLY.test(String(id || ''))) return null;
  const config = storageConfig(env);
  if (!config) throw new Error('library storage is not configured');
  const manifest = await readManifest(request, config, fetchImpl);
  const items = publicLibraryItems(manifest);
  return items.find(function (item) { return item.id === String(id).toLowerCase(); }) || null;
}

// القائمة العامة كاملة (نفس ما يعيده /api/library) لمن يحتاجها داخل العامل.
// null يعني أن الإعداد غير مكتمل، والخطأ يعني أن المانيفست تعذرت قراءته.
export async function publicLibraryCatalog(request, env, fetchImpl) {
  const config = storageConfig(env);
  if (!config) return null;
  const manifest = await readManifest(request, config, fetchImpl);
  return publicLibraryItems(manifest);
}

function objectUrl(config, key) {
  const encoded = String(key).split('/').map(encodeURIComponent).join('/');
  return config.origin + '/storage/v1/object/' + config.bucket + '/' + encoded;
}

async function storageRequest(config, key, init, fetchImpl) {
  const headers = new Headers((init && init.headers) || {});
  headers.set('apikey', config.serviceKey);
  headers.set('Authorization', 'Bearer ' + config.serviceKey);
  return fetchImpl(objectUrl(config, key), { ...(init || {}), headers });
}

// المانيفست يُقرأ مع كل طلب ملف؛ تخزينه 60 ثانية في Cache API يمنع قراءة إضافية
// من Supabase لكل طلب Range أثناء تشغيل مقطع صوتي.
function manifestCacheKey(request) {
  try {
    return new Request(new URL('/__internal/library-manifest-v1', new URL(request.url).origin).href, { method: 'GET' });
  } catch {
    return null;
  }
}

function cacheStore() {
  try {
    return typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}

async function readManifest(request, config, fetchImpl) {
  const store = cacheStore();
  const cacheKey = store ? manifestCacheKey(request) : null;
  if (store && cacheKey) {
    try {
      const hit = await store.match(cacheKey);
      if (hit) {
        const cached = await hit.json();
        if (isValidManifest(cached)) return cached;
      }
    } catch { /* التخزين المؤقت اختياري */ }
  }

  const response = await storageRequest(config, LIBRARY_MANIFEST_KEY, { method: 'GET' }, fetchImpl);
  if (!response.ok) throw new Error('library manifest HTTP ' + response.status);
  let manifest;
  try {
    manifest = JSON.parse(await response.text());
  } catch {
    throw new Error('library manifest is not valid JSON');
  }
  if (!isValidManifest(manifest)) throw new Error('library manifest is invalid');

  if (store && cacheKey) {
    try {
      const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      headers.set('Cache-Control', 'max-age=' + LIBRARY_MANIFEST_MAX_AGE_SECONDS);
      await store.put(cacheKey, new Response(JSON.stringify(manifest), { status: 200, headers }));
    } catch { /* التخزين المؤقت اختياري */ }
  }
  return manifest;
}

function libraryCacheControl(request) {
  const isPublicGet = request.method === 'GET' &&
    !request.headers.has('authorization') && !request.headers.has('cookie');
  return isPublicGet
    ? 'public, max-age=' + LIBRARY_CACHE_SECONDS + ', s-maxage=' + LIBRARY_CACHE_SECONDS
    : 'no-store';
}

async function libraryListRoute(request, config, fetchImpl) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET, HEAD' });
  }
  let manifest;
  try {
    manifest = await readManifest(request, config, fetchImpl);
  } catch {
    return jsonResponse(503, { error: 'تعذر تحميل المكتبة الآن.' });
  }
  const body = JSON.stringify({ items: publicLibraryItems(manifest) });
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': libraryCacheControl(request),
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Authorization, Cookie'
    }
  });
}

function contentDisposition(item) {
  const inline = item.kind === 'audio' || item.kind === 'video' || item.kind === 'image';
  const encoded = encodeURIComponent(String(item.fileName || 'file'))
    .replace(/[!'()*]/g, function (character) {
      return '%' + character.charCodeAt(0).toString(16).toUpperCase();
    });
  return (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encoded;
}

async function libraryFileRoute(request, config, fetchImpl, fileId) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET, HEAD' });
  }
  let manifest;
  try {
    manifest = await readManifest(request, config, fetchImpl);
  } catch {
    return jsonResponse(503, { error: 'تعذر تحميل الملف الآن.' });
  }
  const item = manifest.items.find(function (candidate) {
    return candidate.id === fileId && candidate.status === 'approved';
  });
  if (!item) return jsonResponse(404, { error: 'الملف غير موجود.' });

  const objectKey = item.objectKey || buildObjectKey(item.kind, item.id, item.fileName);
  const range = request.headers.get('range');
  const init = { method: request.method };
  if (range && request.method === 'GET') init.headers = { Range: range };
  if (request.method === 'HEAD') init.headers = { Range: 'bytes=0-0' };

  let upstream;
  try {
    upstream = await storageRequest(config, objectKey, { ...init, signal: AbortSignal.timeout(30000) }, fetchImpl);
  } catch {
    return jsonResponse(502, { error: 'تعذر تحميل الملف الآن.' });
  }
  if (upstream.status === 404) return jsonResponse(404, { error: 'الملف غير موجود.' });
  if (upstream.status === 416) {
    const headers = new Headers({ 'Content-Range': upstream.headers.get('content-range') || 'bytes */*', 'Accept-Ranges': 'bytes' });
    return new Response(null, { status: 416, headers });
  }
  if (!upstream.ok && upstream.status !== 206) {
    return jsonResponse(502, { error: 'تعذر تحميل الملف الآن.' });
  }

  const status = upstream.status === 206 ? 206 : 200;
  const headers = new Headers();
  headers.set('Content-Type', item.mimeType || upstream.headers.get('content-type') || 'application/octet-stream');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Disposition', contentDisposition(item));
  headers.set('X-Content-Type-Options', 'nosniff');
  const length = upstream.headers.get('content-length');
  if (length) headers.set('Content-Length', length);
  const contentRange = upstream.headers.get('content-range');
  if (status === 206 && contentRange) headers.set('Content-Range', contentRange);

  if (request.method === 'HEAD') return new Response(null, { status, headers });
  return new Response(upstream.body, { status, headers });
}

// ---- سؤال الزائر ------------------------------------------------------------

// حد لكل عنوان IP. العدّاد الحقيقي في الـDurable Object (ASSISTANT_LIMITER) لأن العزلات
// كثيرة والعدّاد في ذاكرة العزل الواحد كان يُضاعف الحد بعددها. الذاكرة المحلية بديل فقط
// حين لا يكون الربط موجودًا (اختبارات، أو نسخة بلا الربط).
const rateLimits = new Map();

function clientAddress(request) {
  const forwarded = request.headers.get('cf-connecting-ip');
  return (forwarded && forwarded.trim()) || 'unknown';
}

function memoryRateLimit(address, now) {
  if (rateLimits.size > 10000) {
    for (const [key, entry] of rateLimits) {
      if (entry.resetAt <= now) rateLimits.delete(key);
    }
  }
  let entry = rateLimits.get(address);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
    rateLimits.set(address, entry);
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count += 1;
  return true;
}

/**
 * الحد المشترك: الـDurable Object يعدّ لكل عنوان IP مرة واحدة لكل العزلات، والذاكرة
 * المحلية تبقى بديلًا حين لا يكون الربط موجودًا. تعذُّر العدّاد لا يفتح الباب: يسقط
 * إلى العدّاد المحلي، وهو أضيق من لا شيء.
 */
async function consumeRateLimit(env, address, now) {
  const limiter = env && env.ASSISTANT_LIMITER;
  if (limiter && typeof limiter.get === 'function' && typeof limiter.idFromName === 'function') {
    try {
      const stub = limiter.get(limiter.idFromName('assistant'));
      const response = await stub.fetch('https://assistant-limiter/consume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: 'questions:' + address, now, limit: RATE_LIMIT, windowMs: RATE_WINDOW_MS })
      });
      if (response.ok) {
        const result = await response.json();
        if (result && typeof result.allowed === 'boolean') return result.allowed;
      }
    } catch { /* العدّاد المشترك غير متاح: العدّاد المحلي أدناه */ }
  }
  return memoryRateLimit(address, now);
}

export function questionsChatId(env) {
  return String((env && (env.TELEGRAM_QUESTIONS_CHAT_ID || env.TELEGRAM_CHAT_ID)) || '').trim();
}

export function questionsDailyCap(env) {
  const parsed = Number.parseInt(env && env.QUESTIONS_DAILY_CAP, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_QUESTIONS_DAILY_CAP;
}

function allowedOrigin(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  let parsedOrigin;
  let requestUrl;
  try {
    parsedOrigin = new URL(origin);
    requestUrl = new URL(request.url);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') return false;
  const configured = [env && env.ALLOWED_ORIGINS, env && env.ALLOWED_ORIGINS_EXTRA]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map(function (value) { return value.trim(); })
    .filter(Boolean);
  if (configured.length > 0) return configured.includes(parsedOrigin.origin);
  return parsedOrigin.host.toLowerCase() === requestUrl.host.toLowerCase();
}

async function verifyTurnstile(token, request, env, fetchImpl) {
  if (!env || !env.TURNSTILE_SECRET_KEY) return { ok: false, unavailable: true };
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) {
    return { ok: false, unavailable: false };
  }
  const form = new URLSearchParams();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token);
  const remoteAddress = clientAddress(request);
  if (remoteAddress !== 'unknown') form.set('remoteip', remoteAddress);
  try {
    const result = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(10000)
    });
    if (!result.ok) return { ok: false, unavailable: true };
    const payload = JSON.parse(await result.text());
    let expectedHostname = '';
    try {
      expectedHostname = new URL(request.headers.get('origin')).hostname.toLowerCase();
    } catch {
      return { ok: false, unavailable: false };
    }
    const hostname = typeof payload.hostname === 'string' ? payload.hostname.toLowerCase() : '';
    return {
      ok: payload.success === true && payload.action === 'submit_question' && hostname === expectedHostname,
      unavailable: false
    };
  } catch {
    return { ok: false, unavailable: true };
  }
}

async function consumeSharedDailyCap(env, cap, now, fetchImpl) {
  const config = storageConfig(env);
  if (!config) throw new Error('Shared daily question budget storage is not configured');
  const response = await fetchImpl(config.origin + '/rest/v1/rpc/consume_question_daily_cap', {
    method: 'POST',
    headers: {
      apikey: config.serviceKey,
      Authorization: 'Bearer ' + config.serviceKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      p_day: new Date(now).toISOString().slice(0, 10),
      p_cap: cap
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Shared daily question budget request failed: HTTP ' + response.status);
  return (await response.json()) === true;
}

/* نص الرسالة كما يقرأه الفريق في تيليجرام: السؤال، ثم تصنيفه، ثم وسيلة التواصل إن وُجدت.
   الرسالة نص عادي بلا parse_mode، فلا تفسير لرموز داخلها. */
export function questionMessage(question, category, contact) {
  // الترتيب ده بيقراه question-replies.js لما المشرف يرد على الرسالة، فسطر التواصل يفضل الأخير.
  const lines = [QUESTION_HEADER, '', question];
  const label = CATEGORY_LABELS.get(category);
  if (label) lines.push('', CATEGORY_PREFIX + label);
  if (contact) lines.push(CONTACT_PREFIX + contact);
  return lines.join('\n');
}

async function sendToTelegram(question, category, contact, env, fetchImpl) {
  const message = questionMessage(question, category, contact);
  let result;
  try {
    result = await fetchImpl('https://api.telegram.org/bot' + cleanValue(env.TELEGRAM_BOT_TOKEN) + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json; charset=utf-8' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ chat_id: questionsChatId(env), text: message })
    });
  } catch {
    throw new Error('تعذر تأكيد إرسال السؤال إلى Telegram.');
  }
  if (!result.ok) throw new Error('تعذر تأكيد إرسال السؤال إلى Telegram.');
  let payload;
  try {
    payload = JSON.parse(await result.text());
  } catch {
    throw new Error('تعذر تأكيد إرسال السؤال إلى Telegram.');
  }
  if (!payload || payload.ok !== true) throw new Error('تعذر تأكيد إرسال السؤال إلى Telegram.');
}

async function questionsRoute(request, env, fetchImpl) {
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'POST' });
  }
  if (!allowedOrigin(request, env)) {
    return jsonResponse(403, { error: 'مصدر الطلب غير مسموح.' });
  }
  if (!cleanValue(env.TELEGRAM_BOT_TOKEN) || !questionsChatId(env)) {
    return jsonResponse(503, { error: 'إعدادات Telegram غير مكتملة على الخادم.' });
  }
  if (!(await consumeRateLimit(env, clientAddress(request), Date.now()))) {
    return jsonResponse(429, { error: 'وصلت إلى حد الإرسال المؤقت. حاول لاحقًا.' });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    return jsonResponse(415, { error: 'يجب إرسال السؤال بصيغة JSON.' });
  }
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return jsonResponse(413, { error: 'حجم الطلب أكبر من المسموح.' });
  }
  let body;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
      return jsonResponse(413, { error: 'حجم الطلب أكبر من المسموح.' });
    }
    body = JSON.parse(text);
  } catch {
    return jsonResponse(400, { error: 'صيغة الطلب غير صالحة.' });
  }
  if (!body || typeof body.question !== 'string') {
    return jsonResponse(400, { error: 'اكتب السؤال بصيغة صحيحة.' });
  }
  const question = body.question.trim();
  if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) {
    return jsonResponse(400, { error: 'يجب أن يكون السؤال بين 5 و1600 حرف.' });
  }

  /* التصنيف ووسيلة التواصل اختياريان، ولا يُحفظان في الموقع: يمران إلى رسالة تيليجرام فقط. */
  let category = '';
  if (body.category !== undefined && body.category !== null && body.category !== '') {
    if (typeof body.category !== 'string' || !CATEGORY_LABELS.has(body.category)) {
      return jsonResponse(400, { error: 'التصنيف غير معروف.' });
    }
    category = body.category;
  }
  let contact = '';
  if (body.contact !== undefined && body.contact !== null && body.contact !== '') {
    if (typeof body.contact !== 'string') {
      return jsonResponse(400, { error: 'وسيلة التواصل غير صالحة.' });
    }
    contact = body.contact.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim();
    if (contact.length < 3 || contact.length > MAX_CONTACT_LENGTH) {
      return jsonResponse(400, { error: 'وسيلة التواصل يجب أن تكون بين 3 و120 حرفًا.' });
    }
  }

  const turnstileEnabled = (env.DEPLOYMENT_ENV === 'production') ||
    env.TURNSTILE_ENABLED === 'true' || Boolean(env.TURNSTILE_SECRET_KEY);
  if (turnstileEnabled) {
    if (!env.TURNSTILE_SECRET_KEY) {
      return jsonResponse(503, { error: 'التحقق الأمني غير متاح حاليًا. حاول لاحقًا.' });
    }
    const verification = await verifyTurnstile(body.turnstileToken, request, env, fetchImpl);
    if (!verification.ok) {
      return verification.unavailable
        ? jsonResponse(503, { error: 'تعذر التحقق الأمني الآن. حاول لاحقًا.' })
        : jsonResponse(403, { error: 'فشل التحقق الأمني. أعد المحاولة.' });
    }
  }

  let withinDailyBudget;
  try {
    withinDailyBudget = await consumeSharedDailyCap(env, questionsDailyCap(env), Date.now(), fetchImpl);
  } catch {
    return jsonResponse(503, { error: 'تعذر التحقق من الحد اليومي للأسئلة الآن. حاول لاحقًا.' });
  }
  if (!withinDailyBudget) {
    return jsonResponse(429, { error: 'بلغ الموقع حد الأسئلة اليومي. حاول غدًا.' });
  }

  try {
    await sendToTelegram(question, category, contact, env, fetchImpl);
  } catch {
    return jsonResponse(502, { error: 'تعذر تأكيد إرسال السؤال إلى Telegram.', telegramSent: false });
  }
  return jsonResponse(200, { telegramSent: true });
}

/**
 * توجيه المسارات العامة الثلاثة. يرجع null للمسار غير المعني أو عندما لا تكتمل
 * إعدادات العامل، فينتهي الطلب بـ 404 عربي في index.js.
 */
export async function publicApiRoute(request, env, fetchImpl) {
  if (!env || env.DEPLOYMENT_ENV !== 'production') return null;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }

  if (url.pathname === '/api/library') {
    const config = storageConfig(env);
    if (!config) return null;
    return libraryListRoute(request, config, fetchImpl);
  }

  const fileMatch = url.pathname.match(LIBRARY_FILE_PATH);
  if (fileMatch) {
    const config = storageConfig(env);
    if (!config) return null;
    return libraryFileRoute(request, config, fetchImpl, fileMatch[1].toLowerCase());
  }

  if (url.pathname === '/api/questions') {
    if (!cleanValue(env.TELEGRAM_BOT_TOKEN) || !questionsChatId(env)) return null;
    if (!storageConfig(env)) return null;
    return questionsRoute(request, env, fetchImpl);
  }

  return null;
  }
