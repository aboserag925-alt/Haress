'use strict';

/**
 * منتدى الحوار على موقع حارس.
 *
 * القراءة للجميع، والكتابة للمسجلين فقط، والمراجعة قبل النشر إلزامية في قسم الشبهات
 * واختيارية (قابلة للتحويل لكل قسم) في بقية الأقسام.
 *
 *   GET  /api/forum/overview            الأقسام وأحدث المواضيع وأرقام المنتدى
 *   GET  /api/forum/category/:slug      مواضيع قسم واحد، صفحة بصفحة
 *   GET  /api/forum/thread/:id          موضوع ومشاركاته
 *   POST /api/forum/threads             موضوع جديد {category, title, body}
 *   POST /api/forum/threads/:id/posts   رد جديد {body}
 *   POST /api/forum/profile             اسم العرض {display_name}
 *
 *   GET  /api/forum/mod/queue           ما ينتظر المراجعة
 *   GET  /api/forum/mod/settings        إعداد المراجعة لكل قسم
 *   POST /api/forum/mod/settings        تحويل المراجعة في قسم {category, review_required, read_only}
 *   POST /api/forum/mod/review          اعتماد أو رفض أو إخفاء {kind, id, decision, note}
 *   POST /api/forum/mod/thread-state    تثبيت أو قفل موضوع {id, pinned, locked}
 *   POST /api/forum/mod/roles           منح دور مشرف أو مدير بالبريد {email, role}
 *
 * الجداول مقفولة على anon و authenticated (RLS بلا سياسات)، وكل قراءة عامة وكل كتابة تمر
 * من هنا بمفتاح service_role بعد التحقق من جلسة Supabase ومن الدور في forum_roles أو admin_users.
 * فلا يستطيع متصفح أن يقرأ موضوعًا معلّقًا، ولا أن يمنح نفسه دورًا، ولا أن يكتب باسم غيره.
 */

import { jsonResponse, readJsonBody, supabaseAccess, listAuthUsers } from './admin-api.js';

export const FORUM_DECISIONS = Object.freeze(['approve', 'reject', 'hide']);
export const VERIFICATION_SCOPES = Object.freeze(['hadith', 'quote', 'translation', 'creed', 'refutation', 'other']);
export const VERIFICATION_VERDICTS = Object.freeze(['verified', 'verified_with_notes', 'rejected']);
export const FORUM_ROLE_VALUES = Object.freeze(['moderator', 'admin', 'none']);
export const TITLE_MIN = 4;
export const TITLE_MAX = 180;
export const BODY_MIN = 2;
export const BODY_MAX = 8000;
export const NAME_MIN = 2;
export const NAME_MAX = 60;
export const PAGE_SIZE = 20;
export const MAX_POSTS_PER_DAY = 40;
const COUNT_CAP = 5000;

export const FORUM_ERRORS = Object.freeze({
  notConfigured: 'خدمة المنتدى غير مهيأة الآن.',
  notFound: 'الموضوع أو القسم غير موجود.',
  signIn: 'سجّل الدخول أولًا لتكتب في المنتدى.',
  membersOnly: 'الكتابة في المنتدى للمسجلين فقط، والقراءة للجميع.',
  readOnly: 'هذا القسم للقراءة فقط الآن.',
  muted: 'حسابك موقوف عن الكتابة في المنتدى. راجع إدارة الموقع.',
  badRequest: 'البيانات المرسلة غير صالحة.',
  title: 'العنوان من ' + TITLE_MIN + ' إلى ' + TITLE_MAX + ' حرفًا.',
  body: 'النص من ' + BODY_MIN + ' إلى ' + BODY_MAX + ' حرفًا.',
  name: 'اسم العرض من ' + NAME_MIN + ' إلى ' + NAME_MAX + ' حرفًا، وبلا بريد إلكتروني.',
  locked: 'هذا الموضوع مغلق، لا يقبل ردودًا جديدة.',
  pendingThread: 'هذا الموضوع ما زال قيد المراجعة.',
  rateLimit: 'كتبت كثيرًا في وقت قصير. جرّب بعد قليل.',
  forbidden: 'هذا الإجراء للمشرفين فقط.',
  decision: 'القرار يجب أن يكون اعتمادًا أو رفضًا أو إخفاءً.',
  role: 'الدور يجب أن يكون مشرفًا أو مديرًا أو إلغاءً.',
  email: 'لا يوجد حساب بهذا البريد.',
  method: 'طريقة الطلب غير مدعومة.',
  verificationTitle: 'عنوان المادة من 4 إلى 180 حرفًا.',
  verificationScope: 'نوع المادة غير صالح.',
  verificationVerdict: 'نتيجة التحقق غير صالحة.',
  upstream: 'تعذر إتمام الطلب الآن. حاول بعد قليل.'
});

function enc(value) {
  return encodeURIComponent(String(value));
}

function noStore(extra) {
  return { 'Cache-Control': 'no-store', Vary: 'Authorization', ...(extra || {}) };
}

/** نص نظيف: بلا محارف تحكم، وبلا سطور فارغة متراكمة، وبطول محدود. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  const normalized = value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return normalized.length > max ? normalized.slice(0, max) : normalized;
}

export function validateTitle(value) {
  const title = cleanText(value, TITLE_MAX);
  return title.length >= TITLE_MIN ? title : null;
}

export function validateBody(value) {
  const body = cleanText(value, BODY_MAX);
  return body.length >= BODY_MIN ? body : null;
}

/** اسم العرض: لا بريد ولا هاتف ولا شيء يشبه بيانات الحساب. */
export function validateDisplayName(value) {
  const name = cleanText(value, NAME_MAX).replace(/\s+/g, ' ');
  if (name.length < NAME_MIN) return null;
  if (name.includes('@') || /\d{6,}/.test(name)) return null;
  return name;
}

/** الحالة التي تُحفظ للموضوع أو المشاركة الجديدة بحسب إعداد المراجعة في القسم. */
export function statusForReview(reviewRequired) {
  return reviewRequired ? 'pending' : 'published';
}

export function pageFrom(value) {
  const page = Number.parseInt(String(value || '1'), 10);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(page, 200);
}

function defaultDisplayName(user) {
  const meta = (user && user.user_metadata) || {};
  const raw = meta.full_name || meta.name || meta.display_name || '';
  const cleaned = validateDisplayName(raw);
  if (cleaned) return cleaned;
  const id = String((user && user.id) || '');
  return id ? 'عضو ' + id.slice(0, 4) : 'عضو';
}

export function verificationView(row) {
  const item = row || {};
  return {
    id: item.id,
    title: item.title || '',
    scope: item.scope || 'other',
    reviewer: item.reviewer_name || '',
    verdict: item.verdict || 'verified',
    summary: item.summary || '',
    verified_at: item.verified_at || item.created_at || null,
    thread_id: item.thread_id || null
  };
}

export function threadView(row, names) {
  const item = row || {};
  return {
    id: item.id,
    category_id: item.category_id,
    title: item.title || '',
    author: names.get(item.author_id) || 'عضو',
    status: item.status || 'published',
    pinned: Boolean(item.pinned),
    locked: Boolean(item.locked),
    replies: Math.max(0, Number(item.posts_count || 0)),
    last_activity_at: item.last_activity_at || item.created_at || null,
    created_at: item.created_at || null
  };
}

export function postView(row, names, viewer) {
  const item = row || {};
  const mine = Boolean(viewer && viewer.user_id && viewer.user_id === item.author_id);
  return {
    id: item.id,
    author: names.get(item.author_id) || 'عضو',
    body: item.body || '',
    status: item.status || 'published',
    mine,
    created_at: item.created_at || null
  };
}

function forumAccess(env, fetchImpl) {
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return null;

  async function authenticate(request) {
    const match = (request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
    if (!match) return null;
    // الرمز لا يُرسل إلا إلى نقطة التحقق في مشروع Supabase نفسه.
    const response = await fetchImpl(access.origin + '/auth/v1/user', {
      headers: { apikey: access.anonKey, Authorization: 'Bearer ' + match[1] },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const user = await response.json();
    return user && user.id ? user : null;
  }

  async function roleFor(userId) {
    const roles = await access.service('/rest/v1/forum_roles?select=role&user_id=eq.' + enc(userId) + '&limit=1');
    if (Array.isArray(roles) && roles.length) return roles[0].role;
    const admins = await access.service('/rest/v1/admin_users?select=user_id&user_id=eq.' + enc(userId) + '&limit=1');
    return Array.isArray(admins) && admins.length ? 'admin' : null;
  }

  async function profileRow(userId) {
    const rows = await access.service(
      '/rest/v1/forum_profiles?select=user_id,display_name,status&user_id=eq.' + enc(userId) + '&limit=1'
    );
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }

  async function ensureProfile(user) {
    const existing = await profileRow(user.id);
    if (existing) return existing;
    const created = await access.service('/rest/v1/forum_profiles', {
      method: 'POST',
      headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
      body: JSON.stringify({ user_id: user.id, display_name: defaultDisplayName(user) })
    });
    if (Array.isArray(created) && created.length) return created[0];
    return { user_id: user.id, display_name: defaultDisplayName(user), status: 'active' };
  }

  async function namesFor(ids) {
    const unique = [...new Set((ids || []).filter(Boolean).map(String))];
    const map = new Map();
    if (!unique.length) return map;
    const rows = await access.service(
      '/rest/v1/forum_profiles?select=user_id,display_name&user_id=in.(' + unique.map(enc).join(',') + ')'
    );
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      if (row && row.user_id) map.set(row.user_id, row.display_name || 'عضو');
    });
    return map;
  }

  async function log(actorId, action, targetType, targetId, note) {
    try {
      await access.service('/rest/v1/forum_moderation_log', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          actor_id: actorId || null,
          action,
          target_type: targetType,
          target_id: targetId || null,
          note: cleanText(note || '', 400)
        })
      });
    } catch {
      // السجل لا يوقف إجراءً تم بالفعل؛ الإجراء نفسه هو المهم.
    }
  }

  return { origin: access.origin, anonKey: access.anonKey, service: access.service, authenticate, roleFor, profileRow, ensureProfile, namesFor, log };
}

async function viewerFor(access, request) {
  const anonymous = { signed_in: false, user_id: null, display_name: '', role: null, can_write: false, can_review: false };
  let user = null;
  try {
    user = await access.authenticate(request);
  } catch {
    user = null;
  }
  if (!user) return anonymous;
  const [role, profile] = await Promise.all([access.roleFor(user.id), access.ensureProfile(user)]);
  const status = (profile && profile.status) || 'active';
  return {
    signed_in: true,
    user_id: user.id,
    display_name: (profile && profile.display_name) || defaultDisplayName(user),
    role: role || null,
    can_write: status === 'active',
    can_review: Boolean(role),
    status
  };
}

async function categoryBySlug(access, slug) {
  const rows = await access.service(
    '/rest/v1/forum_categories?select=id,group_id,slug,title,summary,position,review_required,read_only&slug=eq.' + enc(slug) + '&limit=1'
  );
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

async function countPublished(access, path) {
  const rows = await access.service(path + '&limit=' + COUNT_CAP);
  return Array.isArray(rows) ? rows.length : 0;
}

async function refreshThreadCounters(access, threadId) {
  const posts = await access.service(
    '/rest/v1/forum_posts?select=id&thread_id=eq.' + enc(threadId) + '&status=eq.published&limit=' + COUNT_CAP
  );
  const count = Array.isArray(posts) ? posts.length : 0;
  await access.service('/rest/v1/forum_threads?id=eq.' + enc(threadId), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ posts_count: count, last_activity_at: new Date().toISOString() })
  });
  return count;
}

async function postsToday(access, userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const rows = await access.service(
    '/rest/v1/forum_posts?select=id&author_id=eq.' + enc(userId) + '&created_at=gte.' + enc(since) + '&limit=200'
  );
  return Array.isArray(rows) ? rows.length : 0;
}

async function overviewRoute(access, request) {
  const viewer = await viewerFor(access, request);
  const [groups, categories, threads] = await Promise.all([
    access.service('/rest/v1/forum_groups?select=id,slug,title,summary,position&order=position.asc'),
    access.service('/rest/v1/forum_categories?select=id,group_id,slug,title,summary,position,review_required,read_only&order=position.asc'),
    access.service('/rest/v1/forum_threads?select=category_id,posts_count,last_activity_at&status=eq.published&order=last_activity_at.desc&limit=' + COUNT_CAP)
  ]);
  const published = Array.isArray(threads) ? threads : [];
  const byCategory = new Map();
  published.forEach((row) => {
    const key = row.category_id;
    const current = byCategory.get(key) || { threads: 0, replies: 0, last: null };
    current.threads += 1;
    current.replies += Math.max(0, Number(row.posts_count || 0));
    if (!current.last || String(row.last_activity_at || '') > String(current.last)) current.last = row.last_activity_at || null;
    byCategory.set(key, current);
  });
  const latest = published.slice(0, 8);
  const names = await access.namesFor([]);
  return jsonResponse(200, {
    viewer,
    groups: (Array.isArray(groups) ? groups : []).map((group) => ({
      slug: group.slug,
      title: group.title,
      summary: group.summary || '',
      categories: (Array.isArray(categories) ? categories : [])
        .filter((category) => category.group_id === group.id)
        .map((category) => {
          const stat = byCategory.get(category.id) || { threads: 0, replies: 0, last: null };
          return {
            slug: category.slug,
            title: category.title,
            summary: category.summary || '',
            review_required: Boolean(category.review_required),
            read_only: Boolean(category.read_only),
            threads: stat.threads,
            replies: stat.replies,
            last_activity_at: stat.last
          };
        })
    })),
    stats: {
      threads: published.length,
      replies: published.reduce((total, row) => total + Math.max(0, Number(row.posts_count || 0)), 0),
      names: names.size
    },
    latest: latest.map((row) => threadView(row, names))
  }, noStore());
}

async function categoryRoute(access, request, slug) {
  const page = pageFrom(new URL(request.url).searchParams.get('page'));
  const category = await categoryBySlug(access, slug);
  if (!category) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
  const offset = (page - 1) * PAGE_SIZE;
  const rows = await access.service(
    '/rest/v1/forum_threads?select=id,category_id,title,author_id,status,pinned,locked,posts_count,last_activity_at,created_at' +
    '&category_id=eq.' + enc(category.id) + '&status=eq.published' +
    '&order=pinned.desc,last_activity_at.desc&limit=' + PAGE_SIZE + '&offset=' + offset
  );
  const list = Array.isArray(rows) ? rows : [];
  const names = await access.namesFor(list.map((row) => row.author_id));
  const viewer = await viewerFor(access, request);
  return jsonResponse(200, {
    viewer,
    category: {
      slug: category.slug,
      title: category.title,
      summary: category.summary || '',
      review_required: Boolean(category.review_required),
      read_only: Boolean(category.read_only)
    },
    page,
    page_size: PAGE_SIZE,
    has_more: list.length === PAGE_SIZE,
    threads: list.map((row) => threadView(row, names))
  }, noStore());
}

async function threadRoute(access, request, threadId) {
  const rows = await access.service(
    '/rest/v1/forum_threads?select=id,category_id,title,author_id,status,pinned,locked,posts_count,last_activity_at,created_at&id=eq.' + enc(threadId) + '&limit=1'
  );
  const thread = Array.isArray(rows) && rows.length ? rows[0] : null;
  if (!thread) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
  const viewer = await viewerFor(access, request);
  const categoryRows = await access.service(
    '/rest/v1/forum_categories?select=slug,title,review_required,read_only&id=eq.' + enc(thread.category_id) + '&limit=1'
  );
  const category = Array.isArray(categoryRows) && categoryRows.length ? categoryRows[0] : null;
  const postRows = await access.service(
    '/rest/v1/forum_posts?select=id,author_id,body,status,created_at&thread_id=eq.' + enc(thread.id) +
    '&order=created_at.asc&limit=200'
  );
  const visible = (Array.isArray(postRows) ? postRows : []).filter((post) => {
    if (post.status === 'published') return true;
    if (viewer.can_review) return true;
    return Boolean(viewer.user_id && viewer.user_id === post.author_id);
  });
  const threadVisible = thread.status === 'published' || viewer.can_review ||
    Boolean(viewer.user_id && viewer.user_id === thread.author_id);
  if (!threadVisible) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
  const names = await access.namesFor([thread.author_id, ...visible.map((post) => post.author_id)]);
  return jsonResponse(200, {
    viewer,
    category: category ? {
      slug: category.slug,
      title: category.title,
      review_required: Boolean(category.review_required),
      read_only: Boolean(category.read_only)
    } : null,
    thread: threadView(thread, names),
    posts: visible.map((post) => postView(post, names, viewer))
  }, noStore());
}

async function createThreadRoute(access, request) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const profile = await access.ensureProfile(user);
  // الحساب الجديد يُنشأ نشطًا؛ الحجب وحده يوقف الكتابة.
  if (((profile && profile.status) || 'active') !== 'active') {
    return jsonResponse(403, { error: FORUM_ERRORS.muted, code: 'muted' }, noStore());
  }
  const body = await readJsonBody(request, 20000, FORUM_ERRORS.badRequest);
  const category = await categoryBySlug(access, cleanText(body && body.category, 40));
  if (!category) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'no_category' }, noStore());
  if (category.read_only) return jsonResponse(403, { error: FORUM_ERRORS.readOnly, code: 'read_only' }, noStore());
  const title = validateTitle(body && body.title);
  if (!title) return jsonResponse(400, { error: FORUM_ERRORS.title, code: 'title' }, noStore());
  const text = validateBody(body && body.body);
  if (!text) return jsonResponse(400, { error: FORUM_ERRORS.body, code: 'body' }, noStore());
  if ((await postsToday(access, user.id)) >= MAX_POSTS_PER_DAY) {
    return jsonResponse(429, { error: FORUM_ERRORS.rateLimit, code: 'rate_limited' }, noStore());
  }
  const status = statusForReview(category.review_required);
  const created = await access.service('/rest/v1/forum_threads', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ category_id: category.id, author_id: user.id, title, status })
  });
  const thread = Array.isArray(created) && created.length ? created[0] : null;
  if (!thread) return jsonResponse(502, { error: FORUM_ERRORS.upstream, code: 'upstream' }, noStore());
  await access.service('/rest/v1/forum_posts', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ thread_id: thread.id, author_id: user.id, body: text, status })
  });
  if (status === 'published') await refreshThreadCounters(access, thread.id);
  return jsonResponse(201, {
    thread_id: thread.id,
    category: category.slug,
    status,
    review_required: Boolean(category.review_required),
    message: status === 'pending' ? 'موضوعك في قائمة المراجعة، وسيظهر بعد اعتماد المشرف.' : 'نُشر موضوعك.'
  }, noStore());
}

async function createPostRoute(access, request, threadId) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const profile = await access.ensureProfile(user);
  // الحساب الجديد يُنشأ نشطًا؛ الحجب وحده يوقف الكتابة.
  if (((profile && profile.status) || 'active') !== 'active') {
    return jsonResponse(403, { error: FORUM_ERRORS.muted, code: 'muted' }, noStore());
  }
  const body = await readJsonBody(request, 12000, FORUM_ERRORS.badRequest);
  const text = validateBody(body && body.body);
  if (!text) return jsonResponse(400, { error: FORUM_ERRORS.body, code: 'body' }, noStore());
  const rows = await access.service(
    '/rest/v1/forum_threads?select=id,category_id,status,locked&id=eq.' + enc(threadId) + '&limit=1'
  );
  const thread = Array.isArray(rows) && rows.length ? rows[0] : null;
  if (!thread) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
  if (thread.locked) return jsonResponse(409, { error: FORUM_ERRORS.locked, code: 'locked' }, noStore());
  const role = await access.roleFor(user.id);
  if (thread.status !== 'published' && !role) {
    return jsonResponse(409, { error: FORUM_ERRORS.pendingThread, code: 'pending_thread' }, noStore());
  }
  if ((await postsToday(access, user.id)) >= MAX_POSTS_PER_DAY) {
    return jsonResponse(429, { error: FORUM_ERRORS.rateLimit, code: 'rate_limited' }, noStore());
  }
  const categoryRows = await access.service(
    '/rest/v1/forum_categories?select=review_required,read_only,slug&id=eq.' + enc(thread.category_id) + '&limit=1'
  );
  const category = Array.isArray(categoryRows) && categoryRows.length ? categoryRows[0] : null;
  if (!category) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'no_category' }, noStore());
  if (category.read_only) return jsonResponse(403, { error: FORUM_ERRORS.readOnly, code: 'read_only' }, noStore());
  const status = statusForReview(category.review_required);
  const created = await access.service('/rest/v1/forum_posts', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ thread_id: thread.id, author_id: user.id, body: text, status })
  });
  const post = Array.isArray(created) && created.length ? created[0] : null;
  if (!post) return jsonResponse(502, { error: FORUM_ERRORS.upstream, code: 'upstream' }, noStore());
  if (status === 'published') await refreshThreadCounters(access, thread.id);
  return jsonResponse(201, {
    post_id: post.id,
    status,
    message: status === 'pending' ? 'ردك في قائمة المراجعة، وسيظهر بعد اعتماد المشرف.' : 'نُشر ردك.'
  }, noStore());
}

async function profileRoute(access, request) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const body = await readJsonBody(request, 4000, FORUM_ERRORS.badRequest);
  const name = validateDisplayName(body && body.display_name);
  if (!name) return jsonResponse(400, { error: FORUM_ERRORS.name, code: 'display_name' }, noStore());
  await access.ensureProfile(user);
  await access.service('/rest/v1/forum_profiles?user_id=eq.' + enc(user.id), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ display_name: name })
  });
  return jsonResponse(200, { display_name: name }, noStore());
}

async function modQueueRoute(access, request) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const [threads, posts, categories, verifications] = await Promise.all([
    access.service('/rest/v1/forum_threads?select=id,category_id,title,author_id,status,created_at&status=eq.pending&order=created_at.asc&limit=100'),
    access.service('/rest/v1/forum_posts?select=id,thread_id,author_id,body,status,created_at&status=eq.pending&order=created_at.asc&limit=100'),
    access.service('/rest/v1/forum_categories?select=id,slug,title,review_required,read_only&order=position.asc'),
    access.service('/rest/v1/forum_verifications?select=id,title,scope,reviewer_name,verdict,summary,verified_at,thread_id,status&order=verified_at.desc&limit=40')
      .catch(() => [])
  ]);
  const threadRows = Array.isArray(threads) ? threads : [];
  const postRows = Array.isArray(posts) ? posts : [];
  const names = await access.namesFor([...threadRows.map((row) => row.author_id), ...postRows.map((row) => row.author_id)]);
  const titles = new Map(threadRows.map((row) => [row.id, row.title]));
  const categoryNames = new Map((Array.isArray(categories) ? categories : []).map((row) => [row.id, row.title]));
  return jsonResponse(200, {
    viewer,
    threads: threadRows.map((row) => ({
      id: row.id,
      title: row.title,
      author: names.get(row.author_id) || 'عضو',
      category: categoryNames.get(row.category_id) || '',
      created_at: row.created_at
    })),
    posts: postRows.map((row) => ({
      id: row.id,
      thread_id: row.thread_id,
      thread_title: titles.get(row.thread_id) || '',
      author: names.get(row.author_id) || 'عضو',
      body: row.body || '',
      created_at: row.created_at
    })),
    categories: (Array.isArray(categories) ? categories : []).map((row) => ({
      slug: row.slug,
      title: row.title,
      review_required: Boolean(row.review_required),
      read_only: Boolean(row.read_only)
    })),
    verifications: (Array.isArray(verifications) ? verifications : []).map((row) => ({ ...verificationView(row), status: row.status })),
    can_manage_settings: viewer.role === 'admin'
  }, noStore());
}

async function modSettingsRoute(access, request) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  if (request.method.toUpperCase() === 'GET') {
    const rows = await access.service(
      '/rest/v1/forum_categories?select=slug,title,review_required,read_only&order=position.asc'
    );
    return jsonResponse(200, {
      viewer,
      categories: (Array.isArray(rows) ? rows : []).map((row) => ({
        slug: row.slug,
        title: row.title,
        review_required: Boolean(row.review_required),
        read_only: Boolean(row.read_only)
      })),
      can_manage_settings: viewer.role === 'admin'
    }, noStore());
  }
  if (viewer.role !== 'admin') return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const body = await readJsonBody(request, 4000, FORUM_ERRORS.badRequest);
  const category = await categoryBySlug(access, cleanText(body && body.category, 40));
  if (!category) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'no_category' }, noStore());
  const patch = {};
  if (typeof (body && body.review_required) === 'boolean') patch.review_required = body.review_required;
  if (typeof (body && body.read_only) === 'boolean') patch.read_only = body.read_only;
  if (!Object.keys(patch).length) return jsonResponse(400, { error: FORUM_ERRORS.badRequest, code: 'empty' }, noStore());
  await access.service('/rest/v1/forum_categories?slug=eq.' + enc(category.slug), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(patch)
  });
  await access.log(viewer.user_id, 'settings', 'category', category.id, JSON.stringify(patch));
  return jsonResponse(200, { category: category.slug, ...patch }, noStore());
}

async function reviewRoute(access, request) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const body = await readJsonBody(request, 8000, FORUM_ERRORS.badRequest);
  const kind = body && body.kind === 'post' ? 'post' : (body && body.kind === 'thread' ? 'thread' : null);
  const decision = body && FORUM_DECISIONS.includes(body.decision) ? body.decision : null;
  const id = cleanText(body && body.id, 40);
  if (!kind || !decision || !id) return jsonResponse(400, { error: FORUM_ERRORS.decision, code: 'decision' }, noStore());
  const note = cleanText(body && body.note, 400);
  const status = decision === 'approve' ? 'published' : (decision === 'reject' ? 'rejected' : 'hidden');
  const reviewed = { status, reviewed_by: viewer.user_id, reviewed_at: new Date().toISOString(), review_note: note };
  if (kind === 'thread') {
    const rows = await access.service('/rest/v1/forum_threads?select=id&id=eq.' + enc(id) + '&limit=1');
    if (!Array.isArray(rows) || !rows.length) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
    await access.service('/rest/v1/forum_threads?id=eq.' + enc(id), {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(reviewed)
    });
    if (decision === 'approve') {
      // اعتماد الموضوع يعتمد مشاركته الأولى معه؛ الردود تبقى كل واحدة بقرارها.
      const first = await access.service(
        '/rest/v1/forum_posts?select=id,status&thread_id=eq.' + enc(id) + '&order=created_at.asc&limit=1'
      );
      const firstPost = Array.isArray(first) && first.length ? first[0] : null;
      if (firstPost && firstPost.status === 'pending') {
        await access.service('/rest/v1/forum_posts?id=eq.' + enc(firstPost.id), {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ status: 'published', reviewed_by: viewer.user_id, reviewed_at: reviewed.reviewed_at })
        });
      }
      await refreshThreadCounters(access, id);
    }
  } else {
    const rows = await access.service('/rest/v1/forum_posts?select=id,thread_id&id=eq.' + enc(id) + '&limit=1');
    if (!Array.isArray(rows) || !rows.length) return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
    await access.service('/rest/v1/forum_posts?id=eq.' + enc(id), {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(reviewed)
    });
    await refreshThreadCounters(access, rows[0].thread_id);
  }
  await access.log(viewer.user_id, decision, kind, id, note);
  return jsonResponse(200, { kind, id, status }, noStore());
}

async function threadStateRoute(access, request) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const body = await readJsonBody(request, 4000, FORUM_ERRORS.badRequest);
  const id = cleanText(body && body.id, 40);
  const patch = {};
  if (typeof (body && body.pinned) === 'boolean') patch.pinned = body.pinned;
  if (typeof (body && body.locked) === 'boolean') patch.locked = body.locked;
  if (!id || !Object.keys(patch).length) return jsonResponse(400, { error: FORUM_ERRORS.badRequest, code: 'empty' }, noStore());
  await access.service('/rest/v1/forum_threads?id=eq.' + enc(id), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(patch)
  });
  await access.log(viewer.user_id, 'thread_state', 'thread', id, JSON.stringify(patch));
  return jsonResponse(200, { id, ...patch }, noStore());
}

async function rolesRoute(access, request, env) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const body = await readJsonBody(request, 4000, FORUM_ERRORS.badRequest);
  const role = body && FORUM_ROLE_VALUES.includes(body.role) ? body.role : null;
  const email = cleanText(body && body.email, 160).toLowerCase();
  if (!role || !email) return jsonResponse(400, { error: FORUM_ERRORS.role, code: 'role' }, noStore());
  const users = await listAuthUsers(access);
  const userId = [...users.entries()].find(([, address]) => address === email);
  if (!userId) return jsonResponse(404, { error: FORUM_ERRORS.email, code: 'no_user' }, noStore());
  const target = userId[0];
  if (role === 'none') {
    await access.service('/rest/v1/forum_roles?user_id=eq.' + enc(target), {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    });
  } else {
    await access.service('/rest/v1/forum_roles', {
      method: 'POST',
      headers: { Prefer: 'return=minimal,resolution=merge-duplicates' },
      body: JSON.stringify({ user_id: target, role, granted_by: viewer.user_id })
    });
  }
  await access.log(viewer.user_id, 'role', 'role', target, role + ' ' + email);
  return jsonResponse(200, { email, role }, noStore());
}


async function verificationListRoute(access, request) {
  const viewer = await viewerFor(access, request);
  const rows = await access.service(
    '/rest/v1/forum_verifications?select=id,title,scope,reviewer_name,verdict,summary,verified_at,thread_id,status' +
    '&order=verified_at.desc&limit=60'
  );
  const items = (Array.isArray(rows) ? rows : []).filter((row) => row.status === 'published' || viewer.can_review);
  return jsonResponse(200, { viewer, items: items.map((row) => verificationView(row)) }, noStore());
}

async function verificationCreateRoute(access, request) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const body = await readJsonBody(request, 8000, FORUM_ERRORS.badRequest);
  const title = validateTitle(body && body.title);
  if (!title) return jsonResponse(400, { error: FORUM_ERRORS.verificationTitle, code: 'title' }, noStore());
  const scope = body && VERIFICATION_SCOPES.includes(body.scope) ? body.scope : null;
  if (!scope) return jsonResponse(400, { error: FORUM_ERRORS.verificationScope, code: 'scope' }, noStore());
  const verdict = body && VERIFICATION_VERDICTS.includes(body.verdict) ? body.verdict : 'verified';
  const summary = cleanText(body && body.summary, 1200);
  const threadId = body && typeof body.thread_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.thread_id) ? body.thread_id : null;
  const created = await access.service('/rest/v1/forum_verifications', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      title,
      scope,
      verdict,
      summary,
      thread_id: threadId,
      reviewer_id: viewer.user_id,
      reviewer_name: viewer.display_name || '',
      created_by: viewer.user_id,
      status: 'published'
    })
  });
  const row = Array.isArray(created) && created.length ? created[0] : null;
  if (!row) return jsonResponse(502, { error: FORUM_ERRORS.upstream, code: 'upstream' }, noStore());
  await access.log(viewer.user_id, 'verification', 'verification', row.id, title);
  return jsonResponse(201, { item: verificationView(row) }, noStore());
}

async function verificationStateRoute(access, request) {
  const viewer = await viewerFor(access, request);
  if (!viewer.can_review) return jsonResponse(403, { error: FORUM_ERRORS.forbidden, code: 'forbidden' }, noStore());
  const body = await readJsonBody(request, 4000, FORUM_ERRORS.badRequest);
  const id = cleanText(body && body.id, 40);
  const status = body && ['published', 'hidden'].includes(body.status) ? body.status : null;
  if (!id || !status) return jsonResponse(400, { error: FORUM_ERRORS.badRequest, code: 'empty' }, noStore());
  await access.service('/rest/v1/forum_verifications?id=eq.' + enc(id), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ status })
  });
  await access.log(viewer.user_id, 'verification_state', 'verification', id, status);
  return jsonResponse(200, { id, status }, noStore());
}

export async function forumApiRoute(request, env, fetchImpl) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/forum/')) return null;
  const method = request.method.toUpperCase();
  const access = forumAccess(env, fetchImpl);
  if (!access) {
    return jsonResponse(503, { error: FORUM_ERRORS.notConfigured, code: 'not_configured' }, noStore());
  }
  const path = url.pathname.replace(/\/+$/, '');
  try {
    if (path === '/api/forum/overview' && (method === 'GET' || method === 'HEAD')) {
      return await overviewRoute(access, request);
    }
    const categoryMatch = path.match(/^\/api\/forum\/category\/([a-z0-9-]{2,40})$/);
    if (categoryMatch && (method === 'GET' || method === 'HEAD')) {
      return await categoryRoute(access, request, categoryMatch[1]);
    }
    const threadMatch = path.match(/^\/api\/forum\/thread\/([0-9a-f-]{36})$/i);
    if (threadMatch && (method === 'GET' || method === 'HEAD')) {
      return await threadRoute(access, request, threadMatch[1]);
    }
    if (path === '/api/forum/threads' && method === 'POST') return await createThreadRoute(access, request);
    const replyMatch = path.match(/^\/api\/forum\/threads\/([0-9a-f-]{36})\/posts$/i);
    if (replyMatch && method === 'POST') return await createPostRoute(access, request, replyMatch[1]);
    if (path === '/api/forum/profile' && method === 'POST') return await profileRoute(access, request);
    if (path === '/api/forum/mod/queue' && (method === 'GET' || method === 'HEAD')) return await modQueueRoute(access, request);
    if (path === '/api/forum/mod/settings' && ['GET', 'HEAD', 'POST'].includes(method)) {
      return await modSettingsRoute(access, request);
    }
    if (path === '/api/forum/mod/review' && method === 'POST') return await reviewRoute(access, request);
    if (path === '/api/forum/mod/thread-state' && method === 'POST') return await threadStateRoute(access, request);
    if (path === '/api/forum/mod/roles' && method === 'POST') return await rolesRoute(access, request, env);
    if (path === '/api/forum/verification' && (method === 'GET' || method === 'HEAD')) return await verificationListRoute(access, request);
    if (path === '/api/forum/mod/verification' && method === 'POST') return await verificationCreateRoute(access, request);
    if (path === '/api/forum/mod/verification-state' && method === 'POST') return await verificationStateRoute(access, request);
    return jsonResponse(404, { error: FORUM_ERRORS.notFound, code: 'not_found' }, noStore());
  } catch (error) {
    return jsonResponse(502, { error: FORUM_ERRORS.upstream, code: 'upstream' }, noStore());
  }
}
