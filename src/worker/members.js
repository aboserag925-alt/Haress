'use strict';

/**
 * Member subscriptions and the members-only section.
 *
 * A paying subscriber gets a status, not only access:
 *   GET  /api/member/me             حالة اشتراك صاحب الجلسة، والترحيب، والوصول المبكر
 *   POST /api/member/welcome-seen   تعليم رسالة الترحيب كمقروءة (له وحده)
 *   GET  /api/member/library        مكتبة الدروس والأرشيف — للمشترك النشط فقط
 *   GET  /api/members/preview       ما يوجد في القسم، بلا روابط تشغيل، لكل زائر
 *
 * Admin routes (mounted from admin-api.js, behind the existing supervisor gate):
 *   GET    /api/admin/members                قائمة الأعضاء وحالة اشتراكهم
 *   POST   /api/admin/members/subscription   تفعيل أو إيقاف اشتراك بحساب عضو
 *   GET    /api/admin/early-access           مواد الوصول المبكر
 *   POST   /api/admin/early-access           إضافة مادة
 *   DELETE /api/admin/early-access/:id       حذف مادة
 *
 * The subscription status lives in public.member_subscriptions. It is written only here,
 * with the service role, after the caller has been verified as a supervisor, so no member
 * can set their own badge. A member reads only their own row (RLS), and the badge in the
 * page comes from this route, never from anything the browser stores.
 *
 * The payment gateway is not live yet. When it is, it writes the same row
 * (status = 'active', source, current_period_end) and the gate, the badge and the welcome
 * follow without any other change.
 */

import { jsonResponse, readJsonBody, supabaseAccess, listAuthUsers, recordAudit } from './admin-api.js';

export const SUBSCRIPTION_STATUSES = Object.freeze(['none', 'pending', 'active', 'canceled', 'expired']);
export const EARLY_ACCESS_KINDS = Object.freeze(['lecture', 'audio', 'video', 'book']);

export const MEMBER_ERRORS = Object.freeze({
  signIn: 'سجّل الدخول أولًا لعرض قسم المشتركين.',
  subscriptionRequired: 'هذا القسم لأعضاء الاشتراك.',
  notConfigured: 'خدمة الحسابات غير مهيأة الآن.',
  upstream: 'تعذر قراءة حالة الاشتراك الآن. حاول بعد قليل.',
  badRequest: 'البيانات المرسلة غير صالحة.',
  method: 'طريقة الطلب غير مدعومة.',
  email: 'أدخل بريدًا إلكترونيًا صحيحًا.',
  noUser: 'لا يوجد حساب بهذا البريد. أنشئ الحساب أولًا ثم فعّل اشتراكه.',
  action: 'الإجراء يجب أن يكون تفعيلًا أو إيقافًا.',
  earlyTitle: 'عنوان المادة مطلوب وبحد أقصى 180 حرفًا.',
  earlyUrl: 'رابط المادة يجب أن يكون HTTPS صحيحًا.',
  earlyKind: 'نوع المادة غير صالح.',
  earlyWhen: 'موعد النشر العام غير صالح.',
  notAdmin: 'قائمة المشتركين متاحة للمشرفين فقط.',
  notFound: 'المسار غير موجود.'
});

/**
 * The welcome a member sees on first activation.
 *
 * Written in the platform's voice, not quoted from the sheikh. Change the wording here if
 * the administration wants its own; it is the only place the text lives.
 */
export const MEMBER_WELCOME = Object.freeze({
  title: 'أهلًا بك في مجلس أهل الأثر',
  body: 'صار لك مقعد بين المشتركين في مجلس أهل الأثر: الدروس المسلسلة كاملة، وأرشيف الصوتيات، وكل جديد قبل نشره للناس. نسأل الله أن ينفعك بما تسمع، وأن يجعل هذا العلم حجة لك لا عليك، وأن يرزقك العمل به.',
  signature: 'إدارة استراحة أهل الأثر'
});

// The two ways to ask for a subscription while activation is manual. Both addresses are the
// ones the site already publishes on its contact page (app/v3/contact.html).
export const SUBSCRIBE_CONTACT = Object.freeze({
  telegram: 'https://t.me/kha171976',
  email: 'd2157524@gmail.com'
});

const LESSON_COLUMNS = 'id,title,category,sheikh,starts_at,recording_url,stream_url,duration_seconds,content_type';
const MEMBER_LESSON_LIMIT = 200;
const EARLY_ACCESS_LIMIT = 50;
const ADMIN_MEMBER_LIMIT = 200;
const ADMIN_MEMBER_RESPONSE_LIMIT = 100;
const DEFAULT_PERIOD_DAYS = 30;
const MAX_PERIOD_DAYS = 366;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Whether a subscription row currently opens the members section.
 *
 * An active row whose paid period has ended is inactive: the gate closes on its own when
 * current_period_end passes, without a scheduled job and without anyone remembering to
 * switch it off. A row with no end date is open-ended, which is what a manual activation
 * without a period means.
 */
export function subscriptionActive(row, now) {
  if (!row || row.status !== 'active') return false;
  const end = row.current_period_end ? Date.parse(row.current_period_end) : NaN;
  if (!Number.isFinite(end)) return true;
  return end > (now === undefined ? Date.now() : now);
}

/** The subscription facts a member or a supervisor is allowed to see. */
export function subscriptionView(row) {
  const active = subscriptionActive(row);
  return {
    status: (row && row.status) || 'none',
    active,
    plan: (row && row.plan) || '',
    started_at: (row && row.started_at) || null,
    current_period_end: (row && row.current_period_end) || null,
    source: (row && row.source) || null,
    welcome_pending: Boolean(active && row && !row.welcome_seen_at)
  };
}

/** An early-access item, with whether it is still ahead of its public release. */
export function earlyAccessView(item, now) {
  const when = item && item.available_at ? Date.parse(item.available_at) : NaN;
  return {
    id: (item && item.id) || null,
    title: (item && item.title) || '',
    summary: (item && item.summary) || '',
    url: (item && item.url) || null,
    kind: (item && item.kind) || 'lecture',
    available_at: (item && item.available_at) || null,
    early: !Number.isFinite(when) || when > (now === undefined ? Date.now() : now)
  };
}

function bearerToken(request) {
  const match = (request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
  return match ? match[1] : null;
}

function memberAccess(env, fetchImpl) {
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return null;

  // The caller's bearer token is only ever sent to the project's own auth endpoint.
  async function authenticate(request) {
    const token = bearerToken(request);
    if (!token) return null;
    const response = await fetchImpl(access.origin + '/auth/v1/user', {
      headers: { apikey: access.anonKey, Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const user = await response.json();
    return user && user.id ? user : null;
  }

  async function subscriptionFor(userId) {
    const rows = await access.service(
      '/rest/v1/member_subscriptions?select=user_id,status,plan,started_at,current_period_end,source,welcome_seen_at&user_id=eq.' +
      encodeURIComponent(userId) + '&limit=1'
    );
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }

  async function lessons() {
    const rows = await access.service(
      '/rest/v1/lectures?select=' + LESSON_COLUMNS + '&status=eq.published&order=starts_at.desc.nullslast&limit=' + MEMBER_LESSON_LIMIT
    );
    return Array.isArray(rows) ? rows : [];
  }

  async function earlyAccess() {
    const rows = await access.service(
      '/rest/v1/member_early_access?select=id,title,summary,url,kind,available_at&order=available_at.asc.nullslast&limit=' + EARLY_ACCESS_LIMIT
    );
    return Array.isArray(rows) ? rows.map((item) => earlyAccessView(item)) : [];
  }

  return {
    origin: access.origin,
    anonKey: access.anonKey,
    service: access.service,
    authenticateAdmin: access.authenticateAdmin,
    authenticate,
    subscriptionFor,
    lessons,
    earlyAccess
  };
}

function noStore(extra) {
  return { 'Cache-Control': 'no-store', Vary: 'Authorization', ...(extra || {}) };
}

function lessonView(item) {
  return {
    id: item.id,
    title: item.title || '',
    category: item.category || '',
    sheikh: item.sheikh || '',
    starts_at: item.starts_at || null,
    duration_seconds: item.duration_seconds === undefined ? null : item.duration_seconds,
    content_type: item.content_type || null,
    recording_url: item.recording_url || null,
    stream_url: item.stream_url || null
  };
}

async function meRoute(request, access) {
  let user = null;
  try { user = await access.authenticate(request); } catch { user = null; }
  if (!user) return jsonResponse(401, { error: MEMBER_ERRORS.signIn, code: 'signed_out' }, noStore());

  let row = null;
  try { row = await access.subscriptionFor(user.id); } catch { return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore()); }

  const subscription = subscriptionView(row);
  let early = [];
  if (subscription.active) {
    try { early = await access.earlyAccess(); } catch { early = []; }
  }
  return jsonResponse(200, {
    user: { email: user.email || null },
    subscription,
    welcome: subscription.active ? MEMBER_WELCOME : null,
    early_access: early
  }, noStore());
}

async function libraryRoute(request, access, helpers) {
  let user = null;
  try { user = await access.authenticate(request); } catch { user = null; }
  if (!user) return jsonResponse(401, { error: MEMBER_ERRORS.signIn, code: 'signed_out' }, noStore());

  let row = null;
  try { row = await access.subscriptionFor(user.id); } catch { return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore()); }
  const subscription = subscriptionView(row);
  // A non-subscriber is told what the section is and how to join, never given the content.
  if (!subscription.active) {
    return jsonResponse(403, { error: MEMBER_ERRORS.subscriptionRequired, code: 'subscription_required', subscription }, noStore());
  }

  let lessons = [];
  try { lessons = await access.lessons(); } catch { return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore()); }
  let early = [];
  try { early = await access.earlyAccess(); } catch { early = []; }
  let archive = [];
  if (helpers && typeof helpers.archive === 'function') {
    try { archive = await helpers.archive(); } catch { archive = []; }
  }
  return jsonResponse(200, {
    subscription,
    lessons: lessons.map(lessonView),
    archive: Array.isArray(archive) ? archive : [],
    early_access: early
  }, noStore());
}

async function welcomeSeenRoute(request, access) {
  let user = null;
  try { user = await access.authenticate(request); } catch { user = null; }
  if (!user) return jsonResponse(401, { error: MEMBER_ERRORS.signIn, code: 'signed_out' }, noStore());

  let row = null;
  try { row = await access.subscriptionFor(user.id); } catch { return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore()); }
  if (!row) return jsonResponse(403, { error: MEMBER_ERRORS.subscriptionRequired, code: 'subscription_required' }, noStore());
  if (!subscriptionActive(row)) return jsonResponse(403, { error: MEMBER_ERRORS.subscriptionRequired, code: 'subscription_required' }, noStore());

  // The only thing a member may write on their own row: that they read the welcome.
  const updated = await access.service(
    '/rest/v1/member_subscriptions?user_id=eq.' + encodeURIComponent(user.id) + '&select=user_id,welcome_seen_at',
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ welcome_seen_at: new Date().toISOString() })
    }
  );
  const saved = Array.isArray(updated) && updated.length ? updated[0] : null;
  return jsonResponse(200, { ok: true, welcome_seen_at: (saved && saved.welcome_seen_at) || null }, noStore());
}

/**
 * What a non-subscriber sees: how much the section holds and a way to join.
 * No lesson or archive URL is ever included here.
 */
async function previewRoute(access, helpers) {
  const body = {
    ready: false,
    counts: { lessons: 0, archive: 0, early_access: 0 },
    lessons: [],
    subscribe: {
      note: 'الاشتراك يُفعّل يدويًا من إدارة المجلس على حسابك نفسه، ثم يُفتح لك القسم.',
      telegram: SUBSCRIBE_CONTACT.telegram,
      email: SUBSCRIBE_CONTACT.email
    }
  };
  try {
    const lessons = await access.lessons();
    body.counts.lessons = lessons.length;
    body.lessons = lessons.slice(0, 6).map((item) => ({
      title: item.title || '',
      category: item.category || '',
      sheikh: item.sheikh || ''
    }));
    body.ready = true;
  } catch { /* the section still explains what exists */ }
  if (helpers && typeof helpers.archive === 'function') {
    try {
      const archive = await helpers.archive();
      body.counts.archive = Array.isArray(archive) ? archive.length : 0;
      body.ready = true;
    } catch { /* same */ }
  }
  try { body.counts.early_access = (await access.earlyAccess()).length; } catch { /* same */ }
  return jsonResponse(200, body, { 'Cache-Control': 'public, max-age=60', Vary: 'Accept' });
}

/**
 * Returns a Response for the member routes, or null to let the request continue.
 */
export async function memberApiRoute(request, env, fetchImpl, helpers) {
  let url;
  try { url = new URL(request.url); } catch { return null; }
  const pathname = url.pathname;
  const known = pathname === '/api/member/me' ||
    pathname === '/api/member/library' ||
    pathname === '/api/member/welcome-seen' ||
    pathname === '/api/members/preview';
  if (!known) return null;

  const method = request.method;
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'GET, POST, OPTIONS', ...noStore() } });
  }

  const access = memberAccess(env, fetchImpl);
  if (!access) return jsonResponse(503, { error: MEMBER_ERRORS.notConfigured }, noStore());

  if (pathname === '/api/members/preview') {
    if (method !== 'GET') return jsonResponse(405, { error: MEMBER_ERRORS.method }, { Allow: 'GET' });
    return previewRoute(access, helpers);
  }
  if (pathname === '/api/member/me') {
    if (method !== 'GET') return jsonResponse(405, { error: MEMBER_ERRORS.method }, { Allow: 'GET' });
    return meRoute(request, access);
  }
  if (pathname === '/api/member/library') {
    if (method !== 'GET') return jsonResponse(405, { error: MEMBER_ERRORS.method }, { Allow: 'GET' });
    return libraryRoute(request, access, helpers);
  }
  if (method !== 'POST') return jsonResponse(405, { error: MEMBER_ERRORS.method }, { Allow: 'POST' });
  return welcomeSeenRoute(request, access);
}

async function adminMembersList(request, access) {
  const query = String(new URL(request.url).searchParams.get('query') || '').trim().toLowerCase().slice(0, 120);
  let users;
  try { users = await listAuthUsers(access); } catch { users = new Map(); }
  let rows = [];
  try {
    rows = await access.service(
      '/rest/v1/member_subscriptions?select=user_id,status,plan,started_at,current_period_end,source,welcome_seen_at,updated_at&order=updated_at.desc&limit=' + ADMIN_MEMBER_LIMIT
    );
  } catch {
    return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore());
  }
  const byUser = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => { byUser.set(String(row.user_id), row); });

  const items = [];
  users.forEach((email, id) => {
    const row = byUser.get(String(id)) || null;
    if (query) {
      const haystack = (String(email || '') + ' ' + String((row && row.status) || '')).toLowerCase();
      if (!haystack.includes(query)) return;
    }
    items.push({
      id,
      email: email || null,
      ...subscriptionView(row),
      updated_at: (row && row.updated_at) || null
    });
  });
  items.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });
  return jsonResponse(200, {
    items: items.slice(0, ADMIN_MEMBER_RESPONSE_LIMIT),
    total: items.length,
    active: items.filter((item) => item.active).length,
    ready: true
  }, noStore());
}

async function adminSetSubscription(request, access, env, admin) {
  let body;
  try { body = await readJsonBody(request, 4096, 'حجم الطلب كبير.'); } catch { return jsonResponse(400, { error: MEMBER_ERRORS.badRequest }); }

  const email = String((body && body.email) || '').trim().toLowerCase();
  const action = String((body && body.action) || '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return jsonResponse(400, { error: MEMBER_ERRORS.email });
  if (action !== 'activate' && action !== 'deactivate') return jsonResponse(400, { error: MEMBER_ERRORS.action });

  const rawDays = Number(body && body.days);
  const days = Number.isInteger(rawDays) && rawDays > 0 ? Math.min(rawDays, MAX_PERIOD_DAYS) : DEFAULT_PERIOD_DAYS;
  const plan = String((body && body.plan) || 'monthly').trim().slice(0, 60) || 'monthly';

  let users;
  try { users = await listAuthUsers(access); } catch { return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore()); }
  let userId = null;
  for (const [id, value] of users) { if (value === email) { userId = id; break; } }
  if (!userId) return jsonResponse(404, { error: MEMBER_ERRORS.noUser });

  let existing = null;
  try {
    const rows = await access.service(
      '/rest/v1/member_subscriptions?select=user_id,status,started_at,welcome_seen_at&user_id=eq.' + encodeURIComponent(userId) + '&limit=1'
    );
    existing = Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch {
    return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore());
  }

  const now = new Date();
  const payload = action === 'activate'
    ? {
        user_id: userId,
        status: 'active',
        plan,
        started_at: (existing && existing.started_at) || now.toISOString(),
        current_period_end: new Date(now.getTime() + days * 86400000).toISOString(),
        source: 'manual',
        granted_by: admin.id,
        updated_at: now.toISOString()
      }
    : {
        user_id: userId,
        status: 'canceled',
        updated_at: now.toISOString()
      };

  let saved = null;
  try {
    const rows = await access.service('/rest/v1/member_subscriptions?on_conflict=user_id&select=*', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(payload)
    });
    saved = Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch {
    return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore());
  }

  await recordAudit(
    env, admin,
    action === 'activate' ? 'subscription_activated' : 'subscription_canceled',
    email,
    action === 'activate' ? ('فعّل اشتراكًا لمدة ' + days + ' يومًا.') : 'أوقف الاشتراك.'
  );
  return jsonResponse(200, { item: { id: userId, email, ...subscriptionView(saved) } }, noStore());
}

async function adminEarlyAccessList(access) {
  const rows = await access.service(
    '/rest/v1/member_early_access?select=id,title,summary,url,kind,available_at,created_at&order=available_at.asc.nullslast&limit=' + EARLY_ACCESS_LIMIT
  );
  return Array.isArray(rows) ? rows : [];
}

async function adminEarlyAccessCreate(request, access, env, admin) {
  let body;
  try { body = await readJsonBody(request, 8192, 'حجم الطلب كبير.'); } catch { return jsonResponse(400, { error: MEMBER_ERRORS.badRequest }); }

  const title = String((body && body.title) || '').trim();
  if (!title || title.length > 180) return jsonResponse(400, { error: MEMBER_ERRORS.earlyTitle });
  const summary = String((body && body.summary) || '').trim().slice(0, 800);
  const kind = String((body && body.kind) || 'lecture').trim().toLowerCase();
  if (!EARLY_ACCESS_KINDS.includes(kind)) return jsonResponse(400, { error: MEMBER_ERRORS.earlyKind });

  let url = null;
  if (body && body.url) {
    url = String(body.url).trim();
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('bad url');
    } catch {
      return jsonResponse(400, { error: MEMBER_ERRORS.earlyUrl });
    }
  }

  let availableAt = null;
  if (body && body.available_at) {
    const when = Date.parse(String(body.available_at));
    if (!Number.isFinite(when)) return jsonResponse(400, { error: MEMBER_ERRORS.earlyWhen });
    availableAt = new Date(when).toISOString();
  }

  const rows = await access.service('/rest/v1/member_early_access?select=*', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ title, summary, url, kind, available_at: availableAt, created_by: admin.id })
  });
  await recordAudit(env, admin, 'early_access_added', title, 'أضاف مادة وصول مبكر.');
  return jsonResponse(201, { item: (Array.isArray(rows) && rows[0]) || null }, noStore());
}

async function adminEarlyAccessDelete(access, env, admin, id) {
  const rows = await access.service('/rest/v1/member_early_access?id=eq.' + encodeURIComponent(id) + '&select=id,title', {
    method: 'DELETE',
    headers: { Prefer: 'return=representation' }
  });
  const item = Array.isArray(rows) && rows.length ? rows[0] : null;
  if (!item) return jsonResponse(404, { error: MEMBER_ERRORS.notFound });
  await recordAudit(env, admin, 'early_access_removed', item.title || id, 'حذف مادة وصول مبكر.');
  return jsonResponse(200, { removed: id }, noStore());
}

/**
 * Supervisor routes for subscriptions and early access. Mounted from admin-api.js so the
 * caller passes the same admin gate and audit log as every other admin action.
 */
export async function membersAdminRoute(request, access, pathname, env) {
  const method = request.method;
  if (!['GET', 'POST', 'DELETE'].includes(method)) {
    return jsonResponse(405, { error: MEMBER_ERRORS.method }, { Allow: 'GET, POST, DELETE, OPTIONS' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: MEMBER_ERRORS.notAdmin });

  if (pathname === '/api/admin/members' && method === 'GET') {
    return adminMembersList(request, access);
  }
  if (pathname === '/api/admin/members/subscription' && method === 'POST') {
    return adminSetSubscription(request, access, env, admin);
  }
  if (pathname === '/api/admin/early-access' && method === 'GET') {
    try {
      return jsonResponse(200, { items: await adminEarlyAccessList(access) }, noStore());
    } catch {
      return jsonResponse(502, { error: MEMBER_ERRORS.upstream }, noStore());
    }
  }
  if (pathname === '/api/admin/early-access' && method === 'POST') {
    return adminEarlyAccessCreate(request, access, env, admin);
  }
  const target = pathname.match(/^\/api\/admin\/early-access\/([0-9a-f-]{36})$/i);
  if (target && method === 'DELETE') {
    return adminEarlyAccessDelete(access, env, admin, target[1]);
  }
  return jsonResponse(404, { error: MEMBER_ERRORS.notFound });
}
