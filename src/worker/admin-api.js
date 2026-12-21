'use strict';

import { cairoDay, dayOffset } from './site-stats.js';
import { membersAdminRoute } from './members.js';
import { libraryRebuildRoute } from './library-rebuild.js';
import { agentChatRoute } from './agent-chat.js';
import { agentHealthTargetsRoute } from './agent-health-targets.js';
import { agentCenterRoute } from './agent-center.js';
import { answeredQuestionsAdminRoute } from './answered-questions.js';
import { dailyQuestionAdminRoute } from './daily-question.js';

/**
 * Lectures, admin and health routes served natively by the Cloudflare Worker.
 *
 * These routes used to run on the Railway Node service (server/index.js):
 *   GET    /api/health
 *   GET    /api/lectures                    public, published rows only (anon key + RLS)
 *   POST   /api/lectures                    admin
 *   PATCH  /api/lectures/:id                admin
 *   DELETE /api/lectures/:id                admin
 *   GET    /api/admin/session               admin
 *   GET    /api/admin/lectures              admin, all rows
 *   GET    /api/admin/suggestions[/:id]     admin
 *   PATCH  /api/admin/suggestions/:id       admin
 *
 * Behaviour, validation and Arabic messages are copied from server/lecture-api.js,
 * server/suggestions/* and the matching tests. Each route returns null when the Worker
 * is missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or the public Supabase key
 * (SUPABASE_ANON_KEY or SUPABASE_PUBLISHABLE_KEY), so the request keeps going to Railway.
 * The public key is the same publishable key shipped in app/supabase-config.js.
 * Secrets are never returned in a response.
 */

const MAX_TITLE = 180;
const MAX_DESCRIPTION = 4000;
const MAX_SHEIKH = 120;
const MAX_DURATION_SECONDS = 86400;
const LECTURE_BODY_MAX = 16000;
const SUGGESTION_BODY_MAX = 8192;
const UUID = '[0-9a-f-]{36}';
const LECTURE_COLUMNS = 'id,title,description,starts_at,category,stream_url,recording_url,status,sheikh,duration_seconds,content_type,created_at,updated_at';
const JSON_TYPE = /^application\/json(?:\s*;|$)/i;

export function headerSecret(value) {
  return typeof value === 'string' ? value.replace(/^\uFEFF/, '').trim() : '';
}

export function jsonResponse(status, payload, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...(extraHeaders || {})
    }
  });
}

function validUrl(value) {
  if (value === null || value === undefined || value === '') return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validateLecture(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'بيانات المحاضرة غير صالحة.';
  const fields = ['title', 'description', 'starts_at', 'category', 'stream_url', 'recording_url', 'status', 'sheikh', 'duration_seconds', 'content_type'];
  if (Object.keys(body).some((key) => !fields.includes(key))) return 'توجد حقول غير معروفة.';
  if (!partial || Object.hasOwn(body, 'title')) {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > MAX_TITLE) return 'عنوان المحاضرة مطلوب وبحد أقصى 180 حرفًا.';
  }
  if (Object.hasOwn(body, 'description') &&
      (typeof body.description !== 'string' || body.description.length > MAX_DESCRIPTION)) return 'الوصف أطول من المسموح.';
  if (Object.hasOwn(body, 'starts_at') && body.starts_at !== null &&
      (typeof body.starts_at !== 'string' || !Number.isFinite(Date.parse(body.starts_at)))) return 'موعد المحاضرة غير صالح.';
  if (Object.hasOwn(body, 'category') &&
      (typeof body.category !== 'string' || body.category.length > 80)) return 'تصنيف المحاضرة غير صالح.';
  if (Object.hasOwn(body, 'sheikh') && (typeof body.sheikh !== 'string' || body.sheikh.length > MAX_SHEIKH)) return 'اسم الشيخ غير صالح (الحد الأقصى 120 حرفًا).';
  if (Object.hasOwn(body, 'duration_seconds') && body.duration_seconds !== null && (!Number.isInteger(body.duration_seconds) || body.duration_seconds < 0 || body.duration_seconds > MAX_DURATION_SECONDS)) return 'مدة المحاضرة يجب أن تكون رقمًا صحيحًا بين صفر و86400 ثانية.';
  if (Object.hasOwn(body, 'content_type') && body.content_type !== null && !['audio', 'video', 'document'].includes(body.content_type)) return 'نوع المحتوى غير صالح.';
  if (Object.hasOwn(body, 'stream_url') && !validUrl(body.stream_url)) return 'رابط البث يجب أن يكون HTTPS صحيحًا.';
  if (Object.hasOwn(body, 'recording_url') && !validUrl(body.recording_url)) return 'رابط التسجيل يجب أن يكون HTTPS صحيحًا.';
  if (Object.hasOwn(body, 'status') && !['draft', 'published', 'archived'].includes(body.status)) return 'حالة النشر غير صالحة.';
  return null;
}

function normalizeLecture(body, userId) {
  return {
    title: body.title.trim(),
    description: body.description || '',
    starts_at: body.starts_at || null,
    category: body.category || 'محاضرة',
    stream_url: body.stream_url || null,
    recording_url: body.recording_url || null,
    status: body.status || 'draft',
    created_by: userId
  };
}

// Suggestion admin validation (copy of server/suggestions/suggestion-validator.js).
export function validateAdminPatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'التعديل غير صالح.' };
  const allowed = new Set(['status', 'priority']);
  if (!Object.keys(input).length || Object.keys(input).some((key) => !allowed.has(key))) return { error: 'حقول التعديل غير مسموحة.' };
  if (input.status !== undefined && input.status !== 'REJECTED') return { error: 'الحالة غير صالحة.' };
  if (input.priority !== undefined && !['low', 'normal', 'high', 'urgent'].includes(input.priority)) return { error: 'الأولوية غير صالحة.' };
  return { value: input };
}

const AUDIT_META = new Set(['category', 'status', 'priority', 'risk', 'task_id', 'agent', 'result', 'affected_areas']);
function safeMetadata(value) {
  const result = {};
  for (const [key, item] of Object.entries(value || {})) {
    if (!AUDIT_META.has(key)) continue;
    if (typeof item === 'string') result[key] = item.slice(0, 160);
    else if (typeof item === 'boolean' || typeof item === 'number') result[key] = item;
    else if (Array.isArray(item)) result[key] = item.filter((x) => typeof x === 'string').slice(0, 20).map((x) => x.slice(0, 80));
  }
  return result;
}

/**
 * Shared Supabase access. Returns null when the Worker is not configured.
 */
export function supabaseAccess(env, fetchImpl) {
  const base = headerSecret(env && env.SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = headerSecret(env && (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY));
  const serviceKey = headerSecret(env && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!base || !anonKey || !serviceKey) return null;
  let origin;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
    origin = parsed.origin;
  } catch {
    return null;
  }

  async function service(path, init) {
    const response = await fetchImpl(origin + path, {
      ...init,
      headers: {
        apikey: serviceKey,
        Authorization: 'Bearer ' + serviceKey,
        'Content-Type': 'application/json',
        ...((init && init.headers) || {})
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('Supabase request failed: ' + response.status);
    if (response.status === 204) return null;
    return response.json();
  }

  // The caller's bearer token is only ever sent to the project's own auth endpoint.
  async function authenticateAdmin(request) {
    const match = (request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
    if (!match) return null;
    const response = await fetchImpl(origin + '/auth/v1/user', {
      headers: { apikey: anonKey, Authorization: 'Bearer ' + match[1] },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const user = await response.json();
    if (!user || !user.id) return null;
    const admins = await service('/rest/v1/admin_users?select=user_id&user_id=eq.' + encodeURIComponent(user.id) + '&limit=1');
    return admins.length ? user : null;
  }

  async function audit(event, suggestionId, actorUserId, metadata) {
    const response = await fetchImpl(origin + '/rest/v1/ai_audit_events', {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ event_type: event, suggestion_id: suggestionId || null, actor_user_id: actorUserId || null, metadata: safeMetadata(metadata) }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Audit event could not be recorded');
  }

  return { origin, anonKey, service, authenticateAdmin, audit };
}

class BodyError extends Error {
  constructor(status, message) {
    super(message);
    this.statusCode = status;
  }
}

export async function readJsonBody(request, maxBytes, tooLargeMessage) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyError(413, tooLargeMessage);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > maxBytes) throw new BodyError(413, tooLargeMessage);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new BodyError(400, 'Invalid JSON');
  }
}

const NOT_ADMIN_LECTURES = 'هذا الحساب غير مسجل كمشرف.';
const NOT_ADMIN_WRITE = 'هذه العملية متاحة للمشرفين المصرح لهم فقط.';
const METHOD_NOT_SUPPORTED = 'طريقة الطلب غير مدعومة.';

async function lectureRoute(request, access, pathname, env) {
  const method = request.method;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
    return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, POST, PATCH, DELETE, OPTIONS' });
  }

  if (pathname === '/api/lectures' && method === 'GET') {
    try {
      const upstream = await access.fetch(
        access.origin + '/rest/v1/lectures?select=' + LECTURE_COLUMNS + '&status=eq.published&order=starts_at.asc.nullslast',
        { headers: { apikey: access.anonKey, Authorization: 'Bearer ' + access.anonKey, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) }
      );
      if (!upstream.ok) throw new Error('Supabase request failed: ' + upstream.status);
      const items = await upstream.json();
      const isPublicGet = !request.headers.has('authorization') && !request.headers.has('cookie');
      return jsonResponse(200, { items }, {
        'Cache-Control': isPublicGet ? 'public, max-age=120, s-maxage=120' : 'no-store',
        Vary: 'Authorization, Cookie'
      });
    } catch (error) {
      // Supabase could not answer from the Worker. Answer with the failure instead of deferring
      // to another service, so the cause stays visible. The reason is logged (never the key).
      console.error('worker lectures failure:', (error && error.message) || error);
      return jsonResponse(502, { error: 'تعذر جلب جدول المحاضرات الآن.' }, { 'Cache-Control': 'no-store' });
    }
  }

  try {
    if (pathname === '/api/admin/session' || pathname === '/api/admin/lectures') {
      if (method !== 'GET') return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET' });
      const admin = await access.authenticateAdmin(request);
      if (!admin) return jsonResponse(403, { error: NOT_ADMIN_LECTURES });
      if (pathname === '/api/admin/session') {
        return jsonResponse(200, { user: { id: admin.id, email: admin.email || null } });
      }
      const rows = await access.service('/rest/v1/lectures?select=' + LECTURE_COLUMNS + '&order=starts_at.asc.nullslast');
      return jsonResponse(200, { items: rows });
    }

    const user = await access.authenticateAdmin(request);
    if (!user) return jsonResponse(403, { error: NOT_ADMIN_WRITE });
    const id = pathname.match(new RegExp('^/api/lectures/(' + UUID + ')$', 'i'));

    if (method === 'POST' || method === 'PATCH') {
      if (method === 'PATCH' && !id) return jsonResponse(400, { error: 'معرّف المحاضرة غير صالح.' });
      if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) {
        return jsonResponse(415, { error: 'يجب إرسال البيانات بصيغة JSON.' });
      }
      let body;
      try {
        body = await readJsonBody(request, LECTURE_BODY_MAX, 'Request body too large');
      } catch {
        return jsonResponse(400, { error: 'بيانات الطلب غير صالحة.' });
      }
      const invalid = validateLecture(body, method === 'PATCH');
      if (invalid) return jsonResponse(400, { error: invalid });
      if (method === 'POST') {
        const rows = await access.service('/rest/v1/lectures?select=*', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(normalizeLecture(body, user.id))
        });
        await recordAudit(env, user, 'lecture_added', (rows[0] && rows[0].title) || '', 'أضاف محاضرة.');
        return jsonResponse(201, { item: rows[0] });
      }
      const rows = await access.service('/rest/v1/lectures?id=eq.' + id[1] + '&select=*', {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ ...body, updated_at: new Date().toISOString() })
      });
      if (!rows.length) return jsonResponse(404, { error: 'المحاضرة غير موجودة.' });
      await recordAudit(env, user, 'lecture_updated', (rows[0] && rows[0].title) || id[1], 'عدّل محاضرة.');
      return jsonResponse(200, { item: rows[0] });
    }

    if (!id) return jsonResponse(400, { error: 'معرّف المحاضرة غير صالح.' });
    // Deliberate difference from Railway: its handler treats every method that is not POST or PATCH
    // (including an admin GET on /api/lectures/:id) as a delete. The Worker deletes on DELETE only.
    if (method !== 'DELETE') return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'DELETE' });
    await access.service('/rest/v1/lectures?id=eq.' + id[1], { method: 'DELETE' });
    await recordAudit(env, user, 'lecture_deleted', id[1], 'حذف محاضرة.');
    return jsonResponse(200, { ok: true });
  } catch {
    // Same rule for admin operations: report the failure here rather than deferring.
    return jsonResponse(502, { error: 'تعذر تنفيذ العملية على المحاضرات الآن.' }, { 'Cache-Control': 'no-store' });
  }
}

async function suggestionsAdminRoute(request, access, pathname) {
  const method = request.method;
  if (!['GET', 'PATCH'].includes(method)) {
    return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, PATCH' });
  }
  try {
    const user = await access.authenticateAdmin(request);
    if (!user) return jsonResponse(403, { error: NOT_ADMIN_WRITE });
    if (pathname === '/api/admin/suggestions' && method === 'GET') {
      return jsonResponse(200, { items: await access.service('/rest/v1/suggestions?select=*&order=created_at.desc&limit=200') });
    }
    const match = pathname.match(new RegExp('^/api/admin/suggestions/(' + UUID + ')$', 'i'));
    if (!match) return jsonResponse(404, { error: 'الاقتراح غير موجود.' });
    if (method === 'GET') {
      const rows = await access.service('/rest/v1/suggestions?id=eq.' + encodeURIComponent(match[1]) + '&select=*&limit=1');
      const item = rows[0] || null;
      return item ? jsonResponse(200, { item }) : jsonResponse(404, { error: 'الاقتراح غير موجود.' });
    }
    if (!JSON_TYPE.test(request.headers.get('content-type') || '')) return jsonResponse(415, { error: 'أرسل التعديل بصيغة JSON.' });
    const checked = validateAdminPatch(await readJsonBody(request, SUGGESTION_BODY_MAX, 'Request too large'));
    if (checked.error) return jsonResponse(400, { error: checked.error });
    const rows = await access.service('/rest/v1/suggestions?id=eq.' + encodeURIComponent(match[1]) + '&select=*', {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ ...checked.value, updated_at: new Date().toISOString() })
    });
    const item = rows[0] || null;
    if (!item) return jsonResponse(404, { error: 'الاقتراح غير موجود.' });
    try {
      await access.audit(checked.value.status === 'REJECTED' ? 'suggestion.rejected' : 'suggestion.updated', item.id, user.id,
        { status: item.status, priority: item.priority, risk: item.risk });
    } catch { /* audit is best effort, as on Railway */ }
    return jsonResponse(200, { item });
  } catch (error) {
    // Request validation errors keep their status; a Supabase failure is reported as 502.
    if (error && error.statusCode) return jsonResponse(error.statusCode, { error: error.message });
    return jsonResponse(502, { error: 'تعذر تنفيذ العملية على الاقتراحات الآن.' }, { 'Cache-Control': 'no-store' });
  }
}

const NOT_ADMIN_SUPERVISORS = 'هذه العملية متاحة للمشرفين فقط.';
const NOT_ADMIN_STATS = 'هذه الإحصاءات متاحة للمشرفين فقط.';
const NOT_OWNER_SUPERVISORS = 'إدارة المشرفين متاحة لصاحب الحساب فقط. القائمة ظاهرة للعرض دون إضافة أو إزالة.';
// A worker with no owner named cannot be managed by anyone. Say that plainly instead of answering
// "owner only", which reads like the caller simply is not the owner.
const OWNER_NOT_CONFIGURED = 'لم يُضبط مالك الموقع على العامل (OWNER_ADMIN_IDS أو OWNER_ADMIN_EMAILS)، فلا يمكن لأي حساب إضافة مشرفين أو إزالتهم. اضبط السر في المستودع ثم أعد النشر.';
const SUPERVISOR_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Supervisor list, add and remove.
 *
 * Appointing a supervisor used to mean inserting a user id into public.admin_users by hand.
 * These routes do the same thing behind the existing admin gate: the caller's token is verified
 * with Supabase, membership is checked in admin_users, and only then does the Worker use the
 * service role to read or write the table. The list is never exposed to a non-admin, and the
 * service key never leaves the Worker.
 */
export async function listAuthUsers(access) {
  const map = new Map();
  for (let page = 1; page <= 5; page += 1) {
    const body = await access.service('/auth/v1/admin/users?page=' + page + '&per_page=200');
    const users = body && Array.isArray(body.users) ? body.users : (Array.isArray(body) ? body : []);
    users.forEach((user) => {
      if (user && user.id) map.set(String(user.id), String(user.email || '').toLowerCase());
    });
    if (users.length < 200) break;
  }
  return map;
}

/**
 * Who may manage supervisors.
 *
 * Being a supervisor is membership in public.admin_users. Being the owner is a separate thing,
 * named in configuration, so a supervisor cannot promote themselves or remove the owner:
 * OWNER_ADMIN_IDS (the owner's Supabase user id) is safe to keep in wrangler.jsonc, and
 * OWNER_ADMIN_EMAILS belongs in a Worker secret (or the OWNER_ADMIN_EMAILS repository secret the
 * deploy workflow passes in), never in the public config file. With nothing configured, nobody can
 * manage: the rule fails closed rather than falling back to "any supervisor".
 */
function ownerList(value) {
  return String(value || '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

export function isOwner(admin, env) {
  if (!admin) return false;
  const ids = ownerList(env && env.OWNER_ADMIN_IDS);
  const emails = ownerList(env && env.OWNER_ADMIN_EMAILS);
  const id = String(admin.id || '').toLowerCase();
  const email = String(admin.email || '').toLowerCase();
  return (id && ids.includes(id)) || (email && emails.includes(email));
}

/** Whether this deployment names an owner at all (see OWNER_NOT_CONFIGURED). */
export function ownerConfigured(env) {
  return ownerList(env && env.OWNER_ADMIN_IDS).length > 0 || ownerList(env && env.OWNER_ADMIN_EMAILS).length > 0;
}

/**
 * The owner's email address, for seeding the owner's username on first use.
 *
 * The address is configured directly, or read back from the owner's user id: that way a deployment
 * that only names OWNER_ADMIN_IDS still gets the owner's username seeded.
 */
async function ownerEmailFor(env, access) {
  const configured = ownerList(env && env.OWNER_ADMIN_EMAILS)[0];
  if (configured) return configured;
  const id = ownerList(env && env.OWNER_ADMIN_IDS)[0];
  if (!id) return '';
  try {
    const users = await listAuthUsers(access);
    return users.get(id) || '';
  } catch {
    return '';
  }
}

async function supervisorsRoute(request, access, pathname, env) {
  const method = request.method;
  if (!['GET', 'POST', 'DELETE'].includes(method)) {
    return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, POST, DELETE, OPTIONS' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: NOT_ADMIN_SUPERVISORS });
  const owner = isOwner(admin, env);
  const configured = ownerConfigured(env);

  const target = pathname.match(new RegExp('^/api/admin/supervisors/(' + UUID + ')$', 'i'));

  if (method === 'GET' && pathname === '/api/admin/supervisors') {
    const rows = await access.service('/rest/v1/admin_users?select=user_id,created_at&order=created_at.asc');
    let emails = new Map();
    try { emails = await listAuthUsers(access); } catch { /* an email we cannot read stays null */ }
    const items = (Array.isArray(rows) ? rows : []).map((row) => ({
      id: row.user_id,
      email: emails.get(String(row.user_id)) || null,
      created_at: row.created_at || null
    }));
    return jsonResponse(200, { items, me: admin.id, canManage: owner, ownerConfigured: configured });
  }

  if (method === 'POST' && pathname === '/api/admin/supervisors') {
    if (!configured) return jsonResponse(503, { error: OWNER_NOT_CONFIGURED, ownerConfigured: false });
    if (!owner) return jsonResponse(403, { error: NOT_OWNER_SUPERVISORS });
    const body = await readJsonBody(request, 4096, 'حجم الطلب كبير.');
    const email = String((body && body.email) || '').trim().toLowerCase();
    if (!SUPERVISOR_EMAIL.test(email)) return jsonResponse(400, { error: 'أدخل بريدًا إلكترونيًا صحيحًا.' });
    const users = await listAuthUsers(access);
    let userId = null;
    for (const [id, value] of users) { if (value === email) { userId = id; break; } }
    if (!userId) return jsonResponse(404, { error: 'لا يوجد حساب بهذا البريد. أنشئ الحساب أولًا ثم أضفه مشرفًا.' });
    const existing = await access.service('/rest/v1/admin_users?select=user_id&user_id=eq.' + encodeURIComponent(userId) + '&limit=1');
    if (Array.isArray(existing) && existing.length) return jsonResponse(409, { error: 'هذا الحساب مشرف بالفعل.' });
    const created = await access.service('/rest/v1/admin_users', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ user_id: userId })
    });
    const row = Array.isArray(created) ? created[0] : null;
    await recordAudit(env, admin, 'supervisor_added', email, 'أضاف مشرفًا جديدًا.');
    return jsonResponse(201, { item: { id: userId, email, created_at: (row && row.created_at) || null } });
  }

  if (method === 'DELETE' && target) {
    if (!configured) return jsonResponse(503, { error: OWNER_NOT_CONFIGURED, ownerConfigured: false });
    if (!owner) return jsonResponse(403, { error: NOT_OWNER_SUPERVISORS });
    const id = target[1].toLowerCase();
    const rows = await access.service('/rest/v1/admin_users?select=user_id');
    const admins = Array.isArray(rows) ? rows : [];
    const present = admins.some((row) => String(row.user_id).toLowerCase() === id);
    if (!present) return jsonResponse(404, { error: 'هذا الحساب ليس في قائمة المشرفين.' });
    if (admins.length <= 1) return jsonResponse(409, { error: 'لا يمكن إزالة آخر مشرف. أضف مشرفًا آخر أولًا.' });
    await access.service('/rest/v1/admin_users?user_id=eq.' + encodeURIComponent(id), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await recordAudit(env, admin, 'supervisor_removed', id, 'أزال مشرفًا.');
    return jsonResponse(200, { removed: id, remaining: admins.length - 1 });
  }

  return jsonResponse(404, { error: 'المسار غير موجود.' });
}

const ACCOUNTS_TTL_MS = 10 * 60 * 1000;
const ACCOUNTS_PAGE = 1000;
const ACCOUNTS_MAX_PAGES = 10;

/**
 * Real registered accounts, read with the service role.
 *
 * The auth admin endpoint has no total counter, so the only honest count is the users it lists.
 * We ask for 1000 per page and stop at the first short page, which is one request for a small
 * site and a handful for a large one; the result is cached in the stats object for ten minutes so
 * opening the panel repeatedly does not page the auth service at all.
 */
async function fetchAccounts(access) {
  const users = [];
  let truncated = false;
  for (let page = 1; page <= ACCOUNTS_MAX_PAGES; page += 1) {
    const body = await access.service('/auth/v1/admin/users?page=' + page + '&per_page=' + ACCOUNTS_PAGE);
    const list = Array.isArray(body) ? body : (body && Array.isArray(body.users) ? body.users : []);
    list.forEach((user) => {
      if (!user || !user.id) return;
      users.push({
        id: String(user.id),
        email: user.email ? String(user.email) : null,
        created_at: user.created_at || user.createdAt || null
      });
    });
    if (list.length < ACCOUNTS_PAGE) return { users, truncated };
    if (page === ACCOUNTS_MAX_PAGES) truncated = true;
  }
  return { users, truncated };
}

function summarizeAccounts(users, today, truncated) {
  const weekAgo = dayOffset(today, -6);
  let todayCount = 0;
  let weekCount = 0;
  const dated = [];
  users.forEach((user) => {
    if (!user.created_at) return;
    const when = new Date(user.created_at);
    if (Number.isNaN(when.getTime())) return;
    const day = cairoDay(when);
    if (day === today) todayCount += 1;
    if (day >= weekAgo) weekCount += 1;
    dated.push({ email: user.email, created_at: user.created_at, day });
  });
  dated.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const perDay = new Map();
  dated.forEach((row) => { perDay.set(row.day, (perDay.get(row.day) || 0) + 1); });
  const signupSeries = [];
  for (let i = 29; i >= 0; i -= 1) {
    const key = dayOffset(today, -i);
    signupSeries.push({ day: key, hits: perDay.get(key) || 0 });
  }
  return {
    total: users.length,
    today: todayCount,
    week: weekCount,
    newest: dated.slice(0, 5),
    perDay: signupSeries,
    truncated,
    fetchedAt: new Date().toISOString()
  };
}

async function cachedAccounts(stub, access, today) {
  const read = await stub.fetch('https://site-stats/cache?key=accounts', { method: 'GET' });
  let cached = null;
  if (read.ok) {
    const payload = await read.json();
    if (payload && payload.value) cached = { value: payload.value, updatedAt: Number(payload.updatedAt) || 0 };
  }
  if (cached && Date.now() - cached.updatedAt < ACCOUNTS_TTL_MS) return cached.value;
  try {
    const { users, truncated } = await fetchAccounts(access);
    const value = summarizeAccounts(users, today, truncated);
    await stub.fetch('https://site-stats/cache?key=accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value, updatedAt: Date.now() })
    });
    return value;
  } catch {
    // The auth service being unreachable must not blank the panel: the last good count stands.
    return cached ? cached.value : null;
  }
}

/**
 * Owner-only management of the short usernames supervisors sign in with.
 *
 * The mapping is stored in the AdminDirectory Durable Object. On the first read by the owner the
 * directory is seeded with "admin" -> the configured owner email, so the owner has a username
 * immediately without any extra setup.
 */
/**
 * The action log.
 *
 * Every supervisor action and every username change is written here with the acting account, so
 * "who added or removed whom" has one answer. It lives in the AdminDirectory object next to the
 * usernames; a failure to log never blocks the action itself, and the log is readable by any
 * supervisor.
 */
export async function recordAudit(env, admin, action, target, detail) {
  try {
    const directory = env && env.ADMIN_DIRECTORY;
    if (!directory || !admin) return;
    const stub = directory.get(directory.idFromName('admin'));
    await stub.fetch('https://admin-directory/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, target: target || '', detail: detail || '', actorId: admin.id, actorEmail: admin.email || '' })
    });
  } catch { /* the action already happened; a missing log line must not undo it */ }
}

async function auditRoute(request, access, pathname, env) {
  if (request.method !== 'GET') return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, OPTIONS' });
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: NOT_ADMIN_SUPERVISORS });
  const directory = env && env.ADMIN_DIRECTORY;
  if (!directory) return jsonResponse(200, { items: [], ready: false });
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get('limit')) || 50, 1), 200);
  const stub = directory.get(directory.idFromName('admin'));
  const answer = await stub.fetch('https://admin-directory/audit?limit=' + limit, { method: 'GET' });
  const body = await answer.json().catch(() => ({ items: [] }));
  return jsonResponse(200, { items: Array.isArray(body.items) ? body.items : [], ready: true });
}

async function usernamesRoute(request, access, pathname, env) {
  const method = request.method;
  if (!['GET', 'POST', 'DELETE'].includes(method)) {
    return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, POST, DELETE, OPTIONS' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: NOT_ADMIN_SUPERVISORS });
  if (!ownerConfigured(env)) return jsonResponse(503, { error: OWNER_NOT_CONFIGURED, ownerConfigured: false });
  if (!isOwner(admin, env)) return jsonResponse(403, { error: NOT_OWNER_SUPERVISORS });
  const directory = env && env.ADMIN_DIRECTORY;
  if (!directory) return jsonResponse(200, { items: [], ready: false });

  const stub = directory.get(directory.idFromName('admin'));
  const send = (path, payload) => stub.fetch('https://admin-directory' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });

  if (method === 'GET' && pathname === '/api/admin/usernames') {
    const ownerEmail = await ownerEmailFor(env, access);
    if (ownerEmail) {
      try { await send('/seed', { email: ownerEmail }); } catch { /* seeding is a convenience */ }
    }
    const answer = await stub.fetch('https://admin-directory/list', { method: 'GET' });
    const body = await answer.json().catch(() => ({ items: [] }));
    return jsonResponse(200, { items: Array.isArray(body.items) ? body.items : [], ready: true, canManage: true });
  }

  if (method === 'POST' && pathname === '/api/admin/usernames') {
    const payload = await readJsonBody(request, 4096, 'حجم الطلب كبير.');
    const username = String((payload && payload.username) || '').trim().toLowerCase();
    const email = String((payload && payload.email) || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) return jsonResponse(400, { error: 'اسم المستخدم من 3 إلى 24 حرفًا إنجليزيًا أو رقمًا، بلا مسافات.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse(400, { error: 'أدخل بريدًا إلكترونيًا صحيحًا.' });
    const users = await listAuthUsers(access);
    const known = Array.from(users.values()).includes(email);
    if (!known) return jsonResponse(404, { error: 'لا يوجد حساب بهذا البريد. أنشئ الحساب أولًا ثم اربط له اسم دخول.' });
    const answer = await send('/save', { username, email });
    const body = await answer.json().catch(() => ({}));
    if (!answer.ok) return jsonResponse(400, { error: 'تعذر حفظ اسم الدخول.' });
    await recordAudit(env, admin, 'username_saved', username, 'اسم دخول لـ ' + email);
    return jsonResponse(200, { item: body });
  }

  if (method === 'DELETE' && pathname.startsWith('/api/admin/usernames/')) {
    const username = decodeURIComponent(pathname.slice('/api/admin/usernames/'.length)).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) return jsonResponse(400, { error: 'اسم غير صالح.' });
    await send('/delete', { username });
    await recordAudit(env, admin, 'username_removed', username, 'حذف اسم دخول.');
    return jsonResponse(200, { removed: username });
  }

  return jsonResponse(404, { error: 'المسار غير موجود.' });
}

/**
 * Private visitor statistics for the admin panel.
 *
 * The counters live in the SiteStats Durable Object; this route only reads them, and only for a
 * signed-in supervisor. Numbers are Cairo calendar days, the day the sheikh and his students
 * actually live in.
 */
/* أسئلة مساعد الموقع التي لم يجد لها إجابة: تُقرأ من مخزنه للمراجعة، وبلا عناوين IP. */
async function assistantLogRoute(request, access, env) {
  if (request.method !== 'GET') {
    return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, OPTIONS' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: NOT_ADMIN_STATS });

  const empty = { count: 0, items: [], ready: false };
  const log = env && env.ASSISTANT_LOG;
  if (!log) return jsonResponse(200, empty);

  const url = new URL(request.url);
  const asked = Number(url.searchParams.get('limit')) || 100;
  const limit = Math.min(Math.max(asked, 1), 300);
  /* تبويب «أسئلة المساعد»: آخر الأسئلة مع فلتر «بحث فقط» و«مردّش». */
  if (url.pathname === '/api/admin/assistant/questions') {
    const filter = url.searchParams.get('filter') === 'search' ? 'search'
      : (url.searchParams.get('filter') === 'notfound' ? 'notfound' : 'all');
    try {
      const stub = log.get(log.idFromName('assistant'));
      const response = await stub.fetch('https://assistant-log/questions?limit=' + limit + '&filter=' + filter, { method: 'GET' });
      if (!response.ok) return jsonResponse(502, { error: 'تعذر قراءة أسئلة المساعد الآن.' });
      const body = await response.json();
      return jsonResponse(200, {
        filter,
        count: Number(body && body.count) || 0,
        total: Number(body && body.total) || 0,
        items: Array.isArray(body && body.items) ? body.items : [],
        ready: true
      });
    } catch {
      return jsonResponse(502, { error: 'تعذر قراءة أسئلة المساعد الآن.' });
    }
  }
  try {
    const stub = log.get(log.idFromName('assistant'));
    const response = await stub.fetch('https://assistant-log/list?limit=' + limit, { method: 'GET' });
    if (!response.ok) return jsonResponse(502, { error: 'تعذر قراءة أسئلة المساعد الآن.' });
    const body = await response.json();
    return jsonResponse(200, {
      count: Number(body && body.count) || 0,
      items: Array.isArray(body && body.items) ? body.items : [],
      ready: true
    });
  } catch {
    return jsonResponse(502, { error: 'تعذر قراءة أسئلة المساعد الآن.' });
  }
}

async function statsRoute(request, access, pathname, env) {
  if (request.method !== 'GET' || pathname !== '/api/admin/stats') {
    return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'GET, OPTIONS' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: NOT_ADMIN_STATS });

  const empty = { today: 0, yesterday: 0, week: 0, total: 0, topPages: [], topItems: [], accounts: null, ready: false };
  const namespace = env && env.SITE_STATS;
  if (!namespace) return jsonResponse(200, empty);

  const today = cairoDay();
  const rangeDays = Math.min(Math.max(Number(new URL(request.url).searchParams.get('days')) || 14, 7), 90);
  const rangeFrom = dayOffset(today, -(rangeDays - 1));
  const query = '?today=' + today + '&yesterday=' + dayOffset(today, -1) + '&weekAgo=' + dayOffset(today, -6);
  const stub = namespace.get(namespace.idFromName('site'));
  const response = await stub.fetch('https://site-stats/summary' + query, { method: 'GET' });
  if (!response.ok) return jsonResponse(502, { error: 'تعذر قراءة الإحصاءات الآن.' });
  const summary = await response.json();
  const accounts = await cachedAccounts(stub, access, today);
  let series = [];
  try {
    const answer = await stub.fetch('https://site-stats/series?days=' + rangeDays + '&from=' + rangeFrom + '&kind=page', { method: 'GET' });
    const body = await answer.json();
    series = Array.isArray(body && body.days) ? body.days : [];
  } catch { series = []; }
  return jsonResponse(200, {
    today: Number(summary.today) || 0,
    yesterday: Number(summary.yesterday) || 0,
    week: Number(summary.week) || 0,
    total: Number(summary.total) || 0,
    topPages: Array.isArray(summary.topPages) ? summary.topPages : [],
    topItems: Array.isArray(summary.topItems) ? summary.topItems : [],
    series,
    accounts,
    ready: true,
    day: today
  });
}

/**
 * Returns a Response for the routes above, or null to let the request continue
 * (to the next handler, and finally to Railway).
 */
/**
 * Admin and agent routes run in production. On a preview Worker they run only when
 * PREVIEW_ADMIN_ENABLED is explicitly "true", which is how the agent center is exercised
 * against the test Supabase project. Any other value keeps them off, so a stray preview
 * deployment cannot expose admin APIs by default.
 */
const PREVIEW_SUPABASE_HOST = 'bevyztwoijjzfngutnys.supabase.co';

/** عنوان مشروع الاختبار فقط: نسخة المعاينة تحمل مفتاح خدمة، فلا تدير مشروع الإنتاج. */
function previewProjectApproved(env) {
  try {
    return new URL(String((env && env.SUPABASE_URL) || '')).hostname.toLowerCase() === PREVIEW_SUPABASE_HOST;
  } catch {
    return false;
  }
}

export function adminRoutesEnabled(env) {
  if (!env) return false;
  if (env.DEPLOYMENT_ENV === 'production') return true;
  if (env.DEPLOYMENT_ENV !== 'preview' || env.PREVIEW_ADMIN_ENABLED !== 'true') return false;
  /* مسارات الأدمن على نسخة معاينة عامة تعمل على مشروع الاختبار وحده: لو غيّر أحد
     SUPABASE_URL إلى مشروع الإنتاج، تتوقف المسارات بدل أن تخدمه بمفتاح الخدمة. */
  return previewProjectApproved(env);
}

export async function adminApiRoute(request, env, fetchImpl) {
  if (!adminRoutesEnabled(env)) return null;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  const isLecture = pathname === '/api/lectures' || new RegExp('^/api/lectures/' + UUID + '$', 'i').test(pathname);
  const isLectureAdmin = pathname === '/api/admin/session' || pathname === '/api/admin/lectures';
  const isSuggestionAdmin = pathname.startsWith('/api/admin/suggestions');
  const isAnsweredAdmin = pathname === '/api/admin/answered-questions' ||
    new RegExp('^/api/admin/answered-questions/' + UUID + '$', 'i').test(pathname);
  const isDailyQuestionAdmin = pathname === '/api/admin/daily-questions' ||
    new RegExp('^/api/admin/daily-questions/' + UUID + '$', 'i').test(pathname);
  const isSupervisorAdmin = pathname.startsWith('/api/admin/supervisors');
  const isStatsAdmin = pathname === '/api/admin/stats';
  const isUsernamesAdmin = pathname === '/api/admin/usernames' || pathname.startsWith('/api/admin/usernames/');
  const isAuditAdmin = pathname === '/api/admin/audit';
  const isAgentChat = pathname === '/api/admin/agent-chat';
  const isAgentCenter = pathname === '/api/admin/agent-center';
  const isAgentHealthTargets = pathname === '/api/admin/agent-health-targets';
  const isMembersAdmin = pathname === '/api/admin/members' ||
    pathname === '/api/admin/members/subscription' ||
    pathname === '/api/admin/early-access' ||
    /^\/api\/admin\/early-access\/[0-9a-f-]{36}$/i.test(pathname);
  const isLibraryRebuild = pathname === '/api/admin/library/rebuild';
  const isAssistantLog = pathname === '/api/admin/assistant/unanswered' || pathname === '/api/admin/assistant/questions';
  const isHealth = pathname === '/api/health';
  if (!isLecture && !isLectureAdmin && !isSuggestionAdmin && !isAnsweredAdmin && !isDailyQuestionAdmin && !isSupervisorAdmin && !isStatsAdmin && !isUsernamesAdmin && !isAuditAdmin && !isAgentCenter && !isAgentChat && !isAgentHealthTargets && !isMembersAdmin && !isLibraryRebuild && !isAssistantLog && !isHealth) return null;

  const access = supabaseAccess(env, fetchImpl);
  if (!access) return (isAgentCenter || isAgentChat) ? jsonResponse(503,{error:'خدمة الوكلاء غير مهيأة.'},{'Cache-Control':'no-store'}) : null;
  // workerd rejects a call whose `this` is not the global ("Illegal invocation"), so the injected
  // fetch is wrapped instead of being stored and called as a method of the access object.
  access.fetch = (url, init) => fetchImpl(url, init);

  if (request.method === 'OPTIONS' && !isHealth) {
    return new Response(null, { status: 204, headers: { Allow: 'GET, HEAD, POST, PATCH, DELETE, OPTIONS' } });
  }
  if (isHealth) {
    return request.method === 'GET' ? jsonResponse(200, { ok: true }) : null;
  }
  try {
    if (isLibraryRebuild) return await libraryRebuildRoute(request, access, env, fetchImpl);
    if (isAssistantLog) return await assistantLogRoute(request, access, env);
    if (isAgentChat) return await agentChatRoute(request, access, env);
    if (isAgentCenter) return await agentCenterRoute(request, access, env);
    if (isAgentHealthTargets) return await agentHealthTargetsRoute(request, access, env);
    if (isAuditAdmin) return await auditRoute(request, access, pathname, env);
    if (isMembersAdmin) return await membersAdminRoute(request, access, pathname, env);
    if (isUsernamesAdmin) return await usernamesRoute(request, access, pathname, env);
    if (isStatsAdmin) return await statsRoute(request, access, pathname, env);
    if (isSupervisorAdmin) return await supervisorsRoute(request, access, pathname, env);
    if (isSuggestionAdmin) return await suggestionsAdminRoute(request, access, pathname);
    if (isAnsweredAdmin) return await answeredQuestionsAdminRoute(request, access, pathname);
    if (isDailyQuestionAdmin) return await dailyQuestionAdminRoute(request, access, pathname);
    return await lectureRoute(request, access, pathname, env);
  } catch {
    // Any unexpected failure while serving a Supabase-backed route is reported, not deferred.
    return jsonResponse(502, { error: 'تعذر تنفيذ الطلب الآن.' }, { 'Cache-Control': 'no-store' });
  }
}
