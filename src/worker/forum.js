'use strict';

/**
 * «منتدى الحوار»: أقسام ثابتة، موضوع جديد، وردود.
 *
 *   GET  /api/forum/sections              عام: الأقسام التسعة وعدد مواضيع كل قسم
 *   GET  /api/forum/topics?section=       عام: مواضيع قسم واحد، الأحدث نشاطًا أولًا
 *   GET  /api/forum/topics/:id            عام: موضوع واحد بردوده
 *   POST /api/forum/topics                صاحب حساب: موضوع جديد
 *   POST /api/forum/topics/:id/replies    صاحب حساب: رد على موضوع
 *
 * القراءة للجميع بلا حساب. الكتابة تحتاج رمز جلسة صحيح: يُمرَّر كما هو إلى خدمة الحسابات
 * ليتحقق منه مرة واحدة، ثم يُكتب الصف بمفتاح الخدمة من الخادم. لا يصل شيء من رمز الجلسة
 * إلى قاعدة البيانات، ولا يُقرأ رمز من المتصفح كمصدر ثقة.
 *
 * قسم «الشبهات والردود» يكتب فيه المشرفون وحدهم: المواضيع التي تُنشر فيه تُراجع، فلا يتحول
 * إلى ساحة سبّ. بقية الأقسام تكتب فيها أي حساب مسجّل، والقراءة فيها للجميع.
 *
 * حدود النشر: لا يُقبل من العضو أكثر من خمسة مواضيع أو عشرين ردًّا في الساعة. الحدّ يُحسب
 * من الصفوف نفسها، فلا يحتاج جدول عدّاد ولا وظيفة في القاعدة.
 */

import { jsonResponse, supabaseAccess } from './admin-api.js';

export const FORUM_GROUPS = Object.freeze([
  { slug: 'open', label: 'منتدى الحوار المفتوح' },
  { slug: 'shubuhat', label: 'الشبهات والردود' },
  { slug: 'dawah', label: 'ملتقى الدعاة وطلاب العلم' }
]);

/* الأقسام التسعة: الشعب السبعة التي طلبها الشيخ، ثم الشبهات، ثم ملتقى الدعاة.
   الشرح يظهر تحت اسم القسم في الصفحة، ولا يذكر أي جهة تقنية. */
export const FORUM_SECTIONS = Object.freeze([
  { slug: 'nukraniyun', group: 'open', label: 'النكرانيون', summary: 'من أنكر حجية السنة، ومناقشة شبهاته بالدليل.', write: 'members' },
  { slug: 'rawafid', group: 'open', label: 'الروافض', summary: 'مناقشة أصول الإمامية وما يوردونه على أهل السنة.', write: 'members' },
  { slug: 'ahbash', group: 'open', label: 'الأحباش', summary: 'مناقشة مقالات الأحباش في العقيدة والتوحيد.', write: 'members' },
  { slug: 'sufiyya', group: 'open', label: 'الصوفية', summary: 'الفرق بين التصوف السني والطرق المخالفة، وأدب المناقشة.', write: 'members' },
  { slug: 'ashaira', group: 'open', label: 'الأشاعرة', summary: 'مسائل الصفات والقدر بين الأشاعرة وأهل الحديث.', write: 'members' },
  { slug: 'ilhad', group: 'open', label: 'الملاحدة', summary: 'الرد على الإلحاد وشبهاته في الخلق والغاية.', write: 'members' },
  { slug: 'nasara', group: 'open', label: 'النصارى', summary: 'مناقشة عقائد النصارى ومسائل التثليث والكتاب.', write: 'members' },
  { slug: 'shubuhat', group: 'shubuhat', label: 'الشبهات والردود', summary: 'شبهات تُعرض ويُجاب عنها، بمراجعة من المشرفين.', write: 'admins' },
  { slug: 'dawah', group: 'dawah', label: 'ملتقى الدعاة وطلاب العلم', summary: 'مقالات الدعاة وطلاب العلم ومساهماتهم.', write: 'members' }
]);

export const FORUM_ROLES = Object.freeze(['member', 'debater', 'editor']);

/* من يكتب في قسم معيّن: المشرف دائمًا، ثم دور العضو من forum_profiles. */
export function canWriteSection(section, isAdmin, role) {
  if (isAdmin) return true;
  if (!section) return false;
  if (section.write === 'admins') return role === 'debater' || role === 'editor';
  return true;
}

const SECTION_SLUGS = FORUM_SECTIONS.map(function (entry) { return entry.slug; });
const SECTION_BY_SLUG = FORUM_SECTIONS.reduce(function (map, entry) { map[entry.slug] = entry; return map; }, {});

export const FORUM_LIMITS = Object.freeze({
  minTitle: 6,
  maxTitle: 120,
  minBody: 20,
  maxBody: 5000,
  minReply: 2,
  maxBodyBytes: 16 * 1024,
  topicsPerHour: 5,
  repliesPerHour: 20,
  listLimit: 30,
  listMax: 50,
  replyLimit: 200,
  sectionScan: 2000
});

export const FORUM_ERRORS = Object.freeze({
  method: 'طريقة الطلب غير مدعومة.',
  notConfigured: 'المنتدى غير متاح الآن.',
  upstream: 'تعذر تحميل المنتدى الآن. حاول بعد قليل.',
  signIn: 'سجّل الدخول أولًا لتكتب في المنتدى.',
  notAdminSection: 'الكتابة في هذا القسم للمشرفين والمحاورين المعتمدين.',
  nameSaved: 'تم حفظ الاسم.',
  nameTaken: 'هذا الاسم مستخدم بالفعل. اختر اسمًا غيره.',
  nameInvalid: 'الاسم يجب أن يكون بين حرفين و٤٠ حرفًا، وبلا أقواس زاوية.',
  locked: 'هذا الموضوع مقفل، ولا يُقبل فيه رد جديد.',
  notOwner: 'هذه المشاركة ليست لك.',
  notAdmin: 'هذه العملية للمشرفين فقط.',
  replyNotFound: 'الرد غير موجود.',
  notFound: 'العنصر غير موجود.',
  reason: 'اكتب سببًا مختصرًا للإبلاغ (٤ إلى ٥٠٠ حرف).',
  searchShort: 'اكتب كلمتين على الأقل للبحث.',
  roleInvalid: 'الدور يجب أن يكون عضوًا أو محاورًا أو محررًا.',
  noAccount: 'لا يوجد حساب بهذا البريد.',
  section: 'القسم المطلوب غير معروف.',
  title: 'عنوان الموضوع يجب أن يكون بين ٦ و١٢٠ حرفًا.',
  body: 'نص الموضوع يجب أن يكون بين ٢٠ و٥٠٠٠ حرف.',
  reply: 'نص الرد يجب أن يكون بين حرفين و٥٠٠٠ حرف.',
  name: 'الاسم الذي يظهر للناس يجب أن يكون بين حرفين و٤٠ حرفًا.',
  tooMany: 'أرسلت كثيرًا في وقت قصير. انتظر قليلًا ثم حاول مجددًا.',
  topicNotFound: 'الموضوع غير موجود.',
  badRequest: 'صيغة الطلب غير صالحة.',
  tooLarge: 'حجم الطلب أكبر من المسموح.',
  json: 'أرسل الطلب بصيغة JSON.',
  unknownField: 'توجد حقول غير معروفة في الطلب.'
});

const UUID = '[0-9a-f-]{36}';
const TOPIC_COLUMNS = 'id,section,title,author_name,reply_count,created_at,last_activity_at,pinned,locked';
/* status لازم في select التفاصيل: PostgREST يعيد الأعمدة المختارة فقط، فحارس
   row.status من غير العمود في select حارس ميت، ويصير الموضوع غير المنشور مقروءًا للجميع. */
const TOPIC_FULL_COLUMNS = TOPIC_COLUMNS + ',body,author_id,status';
const REPLY_COLUMNS = 'id,author_name,body,created_at,edited_at';

function noStore(extra) {
  return { 'Cache-Control': 'no-store', Vary: 'Authorization', ...(extra || {}) };
}

function cleanText(value) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function collapse(value) {
  return cleanText(value).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** الاسم الظاهر: ما كتبه العضو، وإلا اسم حسابه، وإلا اسم عام. */
export function displayName(provided, user) {
  const given = typeof provided === 'string' ? collapse(provided).replace(/\s+/g, ' ') : '';
  if (given) return given;
  const meta = (user && user.user_metadata) || {};
  const fromAccount = [meta.full_name, meta.name].find(function (value) {
    return typeof value === 'string' && value.trim();
  });
  if (fromAccount) return collapse(fromAccount).replace(/\s+/g, ' ');
  return 'عضو من أهل الأثر';
}

export function validName(value) {
  if (typeof value !== 'string') return false;
  const name = value.trim();
  return name.length >= 2 && name.length <= 40 && !/[<>]/.test(name);
}

/** تحقق واحد لبيانات الموضوع: لا حقول مجهولة، ولا قسم خارج التسعة. */
export function validateTopic(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: FORUM_ERRORS.badRequest };
  const allowed = ['section', 'title', 'body', 'authorName'];
  if (Object.keys(body).some(function (key) { return !allowed.includes(key); })) {
    return { error: FORUM_ERRORS.unknownField };
  }
  if (typeof body.section !== 'string' || !SECTION_SLUGS.includes(body.section)) return { error: FORUM_ERRORS.section };
  const title = collapse(body.title);
  if (title.length < FORUM_LIMITS.minTitle || title.length > FORUM_LIMITS.maxTitle) return { error: FORUM_ERRORS.title };
  const text = collapse(body.body);
  if (text.length < FORUM_LIMITS.minBody || text.length > FORUM_LIMITS.maxBody) return { error: FORUM_ERRORS.body };
  if (body.authorName !== undefined && body.authorName !== '' && !validName(body.authorName)) return { error: FORUM_ERRORS.name };
  return { value: { section: body.section, title: title, body: text, authorName: body.authorName } };
}

export function validateReply(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: FORUM_ERRORS.badRequest };
  const allowed = ['body', 'authorName'];
  if (Object.keys(body).some(function (key) { return !allowed.includes(key); })) {
    return { error: FORUM_ERRORS.unknownField };
  }
  const text = collapse(body.body);
  if (text.length < FORUM_LIMITS.minReply || text.length > FORUM_LIMITS.maxBody) return { error: FORUM_ERRORS.reply };
  if (body.authorName !== undefined && body.authorName !== '' && !validName(body.authorName)) return { error: FORUM_ERRORS.name };
  return { value: { body: text, authorName: body.authorName } };
}

export function topicView(row, withBody) {
  if (!row) return null;
  const view = {
    id: row.id,
    section: row.section,
    title: row.title,
    authorName: row.author_name || '',
    replyCount: Number(row.reply_count) || 0,
    createdAt: row.created_at || null,
    lastActivityAt: row.last_activity_at || null,
    pinned: Boolean(row.pinned),
    locked: Boolean(row.locked),
    editedAt: row.edited_at || null
  };
  if (withBody) view.body = row.body || '';
  return view;
}

export function replyView(row) {
  return {
    id: row.id,
    authorName: row.author_name || '',
    body: row.body || '',
    createdAt: row.created_at || null,
    editedAt: row.edited_at || null
  };
}

/** عدد المواضيع لكل قسم من صفوف القائمة نفسها. */
export function countBySection(rows) {
  const counts = {};
  SECTION_SLUGS.forEach(function (slug) { counts[slug] = 0; });
  (Array.isArray(rows) ? rows : []).forEach(function (row) {
    if (row && Object.prototype.hasOwnProperty.call(counts, row.section)) counts[row.section] += 1;
  });
  return counts;
}

async function readJson(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > FORUM_LIMITS.maxBodyBytes) return { error: 413 };
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: 400 };
  }
  if (new TextEncoder().encode(text).length > FORUM_LIMITS.maxBodyBytes) return { error: 413 };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: 400 };
  }
}

function isJson(request) {
  return /^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '');
}

/** رمز الجلسة يُتحقق منه عند خدمة الحسابات وحدها، ولا يُخزَّن ولا يُسجَّل. */
export function forumAccess(env, fetchImpl) {
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return null;

  async function authenticate(request) {
    const match = (request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
    if (!match) return null;
    const response = await fetchImpl(access.origin + '/auth/v1/user', {
      headers: { apikey: access.anonKey, Authorization: 'Bearer ' + match[1] },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const user = await response.json();
    return user && user.id ? user : null;
  }

  return { origin: access.origin, service: access.service, authenticate, authenticateAdmin: access.authenticateAdmin };
}

/** عدّ ما كتبه العضو في آخر ساعة من الصفوف نفسها. */
async function overLimit(access, table, userId, limit) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const rows = await access.service(
    '/rest/v1/' + table + '?select=id&author_id=eq.' + encodeURIComponent(userId) +
    '&created_at=gte.' + encodeURIComponent(since) + '&limit=' + limit
  );
  return Array.isArray(rows) && rows.length >= limit;
}

/** إحصاء كل قسم من صفوف القائمة: عدد المواضيع، مجموع الردود، وآخر موضوع فيه. */
export function sectionStats(rows) {
  const stats = {};
  SECTION_SLUGS.forEach(function (slug) { stats[slug] = { topicCount: 0, replyCount: 0, lastTopic: null }; });
  (Array.isArray(rows) ? rows : []).forEach(function (row) {
    if (!row || !Object.prototype.hasOwnProperty.call(stats, row.section)) return;
    const entry = stats[row.section];
    entry.topicCount += 1;
    entry.replyCount += Number(row.reply_count) || 0;
    const at = row.last_activity_at || row.created_at || null;
    if (!entry.lastTopic || String(at) > String(entry.lastTopic.at)) {
      entry.lastTopic = { title: row.title || '', authorName: row.author_name || '', at: at };
    }
  });
  return stats;
}

/** صف العضو في المنتدى: اسمه الدائم ودوره، أو null لمن لم يضع اسمًا بعد. */
export async function profileFor(access, userId) {
  if (!userId) return null;
  const rows = await access.service(
    '/rest/v1/forum_profiles?select=user_id,display_name,role&user_id=eq.' + encodeURIComponent(userId) + '&limit=1'
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  return {
    displayName: row.display_name || '',
    role: FORUM_ROLES.includes(row.role) ? row.role : 'member'
  };
}

/** الاسم الذي يُكتب به المنشور: الاسم الدائم إن وُجد، وإلا ما كتبه العضو، وإلا اسم الحساب. */
/* اسم محجوز لعضو آخر: الاسم الدائم في forum_profiles فريد (فهرس القاعدة)، لكن عضوًا بلا
   ملف كان يقدر يكتب باسم عضو آخر مع كل موضوع. هنا يُرفض الاسم المحجوز قبل الكتابة.
   ilike بلا حروف بدل تُطبَّع المسافات والفواصل، فتُهرَّب رموز النمط أولًا. */
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, function (ch) { return '\\' + ch; });
}

async function nameHeldByAnother(access, name, userId) {
  const clean = String(name || '').trim();
  if (!clean) return false;
  const rows = await access
    .service('/rest/v1/forum_profiles?select=user_id&display_name=ilike.' + encodeURIComponent(escapeLike(clean)) + '&limit=1')
    .catch(function () { return []; });
  const row = Array.isArray(rows) ? rows[0] : null;
  return Boolean(row && row.user_id && row.user_id !== userId);
}

export function authorNameFor(profile, provided, user) {
  if (profile && profile.displayName) return profile.displayName;
  return displayName(provided, user);
}

async function isAdminUser(access, request) {
  try {
    return Boolean(await access.authenticateAdmin(request));
  } catch {
    return false;
  }
}

function sectionsResponse(rows) {
  const stats = sectionStats(rows);
  const totals = { topics: 0, replies: 0 };
  SECTION_SLUGS.forEach(function (slug) {
    totals.topics += stats[slug].topicCount;
    totals.replies += stats[slug].replyCount;
  });
  return {
    groups: FORUM_GROUPS.map(function (group) { return { slug: group.slug, label: group.label }; }),
    totals: totals,
    sections: FORUM_SECTIONS.map(function (section) {
      const entry = stats[section.slug];
      return {
        slug: section.slug,
        label: section.label,
        group: section.group,
        summary: section.summary,
        writableBy: section.write,
        topicCount: entry.topicCount,
        replyCount: entry.replyCount,
        lastTopic: entry.lastTopic,
        lastActivityAt: entry.lastTopic ? entry.lastTopic.at : null
      };
    })
  };
}

async function sectionsRoute(request, access) {
  const rows = await access.service(
    '/rest/v1/forum_topics?select=section,last_activity_at,author_name,title,reply_count&status=eq.published&order=last_activity_at.desc&limit=' + FORUM_LIMITS.sectionScan
  );
  return jsonResponse(200, sectionsResponse(rows), { 'Cache-Control': 'public, max-age=60, s-maxage=120' });
}

async function topicsListRoute(request, access, url) {
  const section = (url.searchParams.get('section') || '').trim();
  if (section && !SECTION_SLUGS.includes(section)) return jsonResponse(400, { error: FORUM_ERRORS.section });
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || FORUM_LIMITS.listLimit, 1), FORUM_LIMITS.listMax);
  const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);
  const filter = '&status=eq.published' + (section ? '&section=eq.' + encodeURIComponent(section) : '');
  const rows = await access.service(
    '/rest/v1/forum_topics?select=' + TOPIC_COLUMNS + filter +
    '&order=last_activity_at.desc&limit=' + limit + '&offset=' + offset
  );
  const items = (Array.isArray(rows) ? rows : []).map(function (row) { return topicView(row, false); });
  return jsonResponse(200, {
    items: items,
    section: section || null,
    limit: limit,
    offset: offset,
    hasMore: items.length === limit
  }, noStore());
}

async function topicDetailRoute(request, access, id, isAdmin, viewer) {
  const rows = await access.service(
    '/rest/v1/forum_topics?select=' + TOPIC_FULL_COLUMNS + '&id=eq.' + encodeURIComponent(id) + '&limit=1'
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  /* الفشل مغلق لا مفتوح: أي صف حالته غير published (أو حالتها ساقطة) لا يقرأه غير المشرف،
     والمشرف وحده يرى ما ينتظر المراجعة — مثل مساري الرد والتعديل. */
  if (row.status !== 'published' && !isAdmin) return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  const replies = await access.service(
    '/rest/v1/forum_replies?select=' + REPLY_COLUMNS + ',author_id&topic_id=eq.' + encodeURIComponent(id) +
    '&status=eq.published&order=created_at.asc&limit=' + FORUM_LIMITS.replyLimit
  );
  const topic = topicView(row, true);
  topic.mine = Boolean(viewer && row.author_id === viewer.id);
  const list = (Array.isArray(replies) ? replies : []).map(function (reply) {
    const view = replyView(reply);
    view.mine = Boolean(viewer && reply.author_id === viewer.id);
    return view;
  });
  return jsonResponse(200, { topic: topic, replies: list, canModerate: Boolean(isAdmin) }, noStore());
}

async function createTopicRoute(request, access) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error === 413) return jsonResponse(413, { error: FORUM_ERRORS.tooLarge });
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const checked = validateTopic(parsed.body);
  if (checked.error) return jsonResponse(400, { error: checked.error });

  const section = SECTION_BY_SLUG[checked.value.section];
  const profile = await profileFor(access, user.id).catch(function () { return null; });
  const admin = section.write === 'admins' ? await isAdminUser(access, request) : false;
  if (!canWriteSection(section, admin, profile ? profile.role : 'member')) {
    return jsonResponse(403, { error: FORUM_ERRORS.notAdminSection });
  }

  if (await overLimit(access, 'forum_topics', user.id, FORUM_LIMITS.topicsPerHour)) {
    return jsonResponse(429, { error: FORUM_ERRORS.tooMany }, noStore());
  }

  const authorName = authorNameFor(profile, checked.value.authorName, user);
  if (!profile && await nameHeldByAnother(access, authorName, user.id)) {
    return jsonResponse(409, { error: FORUM_ERRORS.nameTaken, code: 'name_taken' }, noStore());
  }
  const row = {
    section: checked.value.section,
    title: checked.value.title,
    body: checked.value.body,
    author_id: user.id,
    author_name: authorName,
    status: 'published'
  };
  const rows = await access.service('/rest/v1/forum_topics?select=' + TOPIC_COLUMNS, {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(row)
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  if (!item) return jsonResponse(502, { error: FORUM_ERRORS.upstream });
  return jsonResponse(201, { topic: topicView(item, true) }, noStore());
}

async function createReplyRoute(request, access, id) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error === 413) return jsonResponse(413, { error: FORUM_ERRORS.tooLarge });
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const checked = validateReply(parsed.body);
  if (checked.error) return jsonResponse(400, { error: checked.error });

  const topics = await access.service(
    '/rest/v1/forum_topics?select=id,section,status,locked,author_id,title&id=eq.' + encodeURIComponent(id) + '&limit=1'
  );
  const topic = Array.isArray(topics) ? topics[0] : null;
  if (!topic || topic.status !== 'published') return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  if (topic.locked) return jsonResponse(403, { error: FORUM_ERRORS.locked });

  if (await overLimit(access, 'forum_replies', user.id, FORUM_LIMITS.repliesPerHour)) {
    return jsonResponse(429, { error: FORUM_ERRORS.tooMany }, noStore());
  }

  const profile = await profileFor(access, user.id).catch(function () { return null; });
  const replyName = authorNameFor(profile, checked.value.authorName, user);
  if (!profile && await nameHeldByAnother(access, replyName, user.id)) {
    return jsonResponse(409, { error: FORUM_ERRORS.nameTaken, code: 'name_taken' }, noStore());
  }
  const rows = await access.service('/rest/v1/forum_replies?select=' + REPLY_COLUMNS, {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      topic_id: id,
      body: checked.value.body,
      author_id: user.id,
      author_name: replyName,
      status: 'published'
    })
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  if (!item) return jsonResponse(502, { error: FORUM_ERRORS.upstream });
  await notifyReply(access, topic, item, checked.value.body).catch(function () { return null; });
  return jsonResponse(201, { reply: replyView(item) }, noStore());
}

/** تنبيه صاحب الموضوع بأن ردًّا جديدًا وصل. لا يُنبَّه من كتب الرد نفسه. */
async function notifyReply(access, topic, reply, body) {
  if (!topic || !topic.author_id || topic.author_id === reply.author_id) return null;
  const snippet = collapse(body).slice(0, 160);
  return access.service('/rest/v1/forum_notifications', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      user_id: topic.author_id,
      kind: 'topic_reply',
      topic_id: topic.id,
      reply_id: reply.id,
      actor_name: reply.author_name || 'عضو',
      snippet: snippet
    })
  });
}

/** حالة العضو في المنتدى: اسمه الدائم، ودوره، وما يستطيع الكتابة فيه. */
async function meRoute(request, access) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const profile = await profileFor(access, user.id).catch(function () { return null; });
  const admin = await isAdminUser(access, request);
  return jsonResponse(200, {
    displayName: profile && profile.displayName ? profile.displayName : displayName('', user),
    permanentName: Boolean(profile && profile.displayName),
    role: profile ? profile.role : 'member',
    admin: admin,
    canWriteShubuhat: canWriteSection(SECTION_BY_SLUG.shubuhat, admin, profile ? profile.role : 'member')
  }, noStore());
}

/** حفظ الاسم الدائم للعضو. الاسم واحد لكل مشاركاته من الآن فصاعدًا. */
async function saveMeRoute(request, access) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error === 413) return jsonResponse(413, { error: FORUM_ERRORS.tooLarge });
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const body = parsed.body || {};
  if (Object.keys(body).some(function (key) { return key !== 'displayName'; })) {
    return jsonResponse(400, { error: FORUM_ERRORS.unknownField });
  }
  if (!validName(body.displayName)) return jsonResponse(400, { error: FORUM_ERRORS.nameInvalid });
  const name = collapse(body.displayName).replace(/\s+/g, ' ');
  try {
    await access.service('/rest/v1/forum_profiles?on_conflict=user_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        user_id: user.id,
        display_name: name,
        updated_at: new Date().toISOString()
      })
    });
  } catch (error) {
    /* فهرس القاعدة يمنع تكرار الاسم (بعد التطبيع): 409 من PostgREST يعني الاسم مأخوذ. */
    if (error && error.status === 409) {
      return jsonResponse(409, { error: FORUM_ERRORS.nameTaken, code: 'name_taken' }, noStore());
    }
    return jsonResponse(502, { error: FORUM_ERRORS.upstream }, noStore());
  }
  return jsonResponse(200, { displayName: name, saved: true }, noStore());
}

/* ---------- تعديل وحذف المشاركة، والإدارة، والإبلاغ ---------- */

/** صاحب المشاركة أو مشرف: القرار واحد في كل المسارات. */
function canManage(row, user, admin) {
  return Boolean(admin) || Boolean(row && row.author_id && row.author_id === user.id);
}

async function topicRow(access, id) {
  const rows = await access.service(
    '/rest/v1/forum_topics?select=id,section,title,body,author_id,status,pinned,locked&id=eq.' + encodeURIComponent(id) + '&limit=1'
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function replyRow(access, id) {
  const rows = await access.service(
    '/rest/v1/forum_replies?select=id,topic_id,body,author_id,status&id=eq.' + encodeURIComponent(id) + '&limit=1'
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

function patchFields(body, allow) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: FORUM_ERRORS.badRequest };
  const keys = Object.keys(body);
  if (!keys.length) return { error: FORUM_ERRORS.badRequest };
  if (keys.some(function (key) { return !allow.includes(key); })) return { error: FORUM_ERRORS.unknownField };
  return { value: body };
}

async function editTopicRoute(request, access, id) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const admin = await isAdminUser(access, request);
  const row = await topicRow(access, id);
  if (!row || row.status !== 'published') return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  if (!canManage(row, user, admin)) return jsonResponse(403, { error: FORUM_ERRORS.notOwner });
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error === 413) return jsonResponse(413, { error: FORUM_ERRORS.tooLarge });
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const fields = patchFields(parsed.body, ['title', 'body']);
  if (fields.error) return jsonResponse(400, { error: fields.error });
  const patch = { edited_at: new Date().toISOString() };
  if (Object.hasOwn(fields.value, 'title')) {
    const title = collapse(fields.value.title);
    if (title.length < FORUM_LIMITS.minTitle || title.length > FORUM_LIMITS.maxTitle) return jsonResponse(400, { error: FORUM_ERRORS.title });
    patch.title = title;
  }
  if (Object.hasOwn(fields.value, 'body')) {
    const text = collapse(fields.value.body);
    if (text.length < FORUM_LIMITS.minBody || text.length > FORUM_LIMITS.maxBody) return jsonResponse(400, { error: FORUM_ERRORS.body });
    patch.body = text;
  }
  const rows = await access.service('/rest/v1/forum_topics?id=eq.' + encodeURIComponent(id) + '&select=' + TOPIC_FULL_COLUMNS, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(patch)
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  if (!item) return jsonResponse(502, { error: FORUM_ERRORS.upstream });
  return jsonResponse(200, { topic: topicView(item, true) }, noStore());
}

async function deleteTopicRoute(request, access, id) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const admin = await isAdminUser(access, request);
  const row = await topicRow(access, id);
  if (!row) return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  if (!canManage(row, user, admin)) return jsonResponse(403, { error: FORUM_ERRORS.notOwner });
  await access.service('/rest/v1/forum_topics?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
  return jsonResponse(200, { deleted: true }, noStore());
}

async function editReplyRoute(request, access, id) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const admin = await isAdminUser(access, request);
  const row = await replyRow(access, id);
  if (!row) return jsonResponse(404, { error: FORUM_ERRORS.replyNotFound });
  if (!canManage(row, user, admin)) return jsonResponse(403, { error: FORUM_ERRORS.notOwner });
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const fields = patchFields(parsed.body, ['body']);
  if (fields.error) return jsonResponse(400, { error: fields.error });
  const text = collapse(fields.value.body);
  if (text.length < FORUM_LIMITS.minReply || text.length > FORUM_LIMITS.maxBody) return jsonResponse(400, { error: FORUM_ERRORS.reply });
  const rows = await access.service('/rest/v1/forum_replies?id=eq.' + encodeURIComponent(id) + '&select=' + REPLY_COLUMNS, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ body: text, edited_at: new Date().toISOString() })
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  if (!item) return jsonResponse(502, { error: FORUM_ERRORS.upstream });
  return jsonResponse(200, { reply: replyView(item) }, noStore());
}

async function deleteReplyRoute(request, access, id) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const admin = await isAdminUser(access, request);
  const row = await replyRow(access, id);
  if (!row) return jsonResponse(404, { error: FORUM_ERRORS.replyNotFound });
  if (!canManage(row, user, admin)) return jsonResponse(403, { error: FORUM_ERRORS.notOwner });
  await access.service('/rest/v1/forum_replies?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
  return jsonResponse(200, { deleted: true }, noStore());
}

/** تثبيت وقفل ونقل موضوع: للمشرف وحده. */
async function moderateTopicRoute(request, access, id) {
  const admin = await isAdminUser(access, request);
  if (!admin) return jsonResponse(403, { error: FORUM_ERRORS.notAdmin });
  const row = await topicRow(access, id);
  if (!row) return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const fields = patchFields(parsed.body, ['pinned', 'locked', 'section']);
  if (fields.error) return jsonResponse(400, { error: fields.error });
  const patch = {};
  if (Object.hasOwn(fields.value, 'pinned')) patch.pinned = Boolean(fields.value.pinned);
  if (Object.hasOwn(fields.value, 'locked')) patch.locked = Boolean(fields.value.locked);
  if (Object.hasOwn(fields.value, 'section')) {
    if (!SECTION_SLUGS.includes(fields.value.section)) return jsonResponse(400, { error: FORUM_ERRORS.section });
    patch.section = fields.value.section;
  }
  if (!Object.keys(patch).length) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const rows = await access.service('/rest/v1/forum_topics?id=eq.' + encodeURIComponent(id) + '&select=' + TOPIC_FULL_COLUMNS, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(patch)
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  if (!item) return jsonResponse(502, { error: FORUM_ERRORS.upstream });
  return jsonResponse(200, { topic: topicView(item, true) }, noStore());
}

/** إبلاغ عضو عن مشاركة: لا يحذف شيئًا، ويظهر للمشرفين في قائمة واحدة. */
async function createReportRoute(request, access) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const body = parsed.body || {};
  if (Object.keys(body).some(function (key) { return !['targetType', 'targetId', 'reason'].includes(key); })) {
    return jsonResponse(400, { error: FORUM_ERRORS.unknownField });
  }
  const targetType = body.targetType;
  const targetId = String(body.targetId || '');
  const reason = collapse(body.reason);
  if (!['topic', 'reply'].includes(targetType) || !new RegExp('^' + UUID + '$', 'i').test(targetId)) {
    return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  }
  if (reason.length < 4 || reason.length > 500) return jsonResponse(400, { error: FORUM_ERRORS.reason });
  const target = targetType === 'topic' ? await topicRow(access, targetId) : await replyRow(access, targetId);
  if (!target) return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  const topicId = targetType === 'topic' ? target.id : target.topic_id;
  const rows = await access.service('/rest/v1/forum_reports?select=id,created_at', {
    method: 'POST',
    headers: { Prefer: 'return=representation,resolution=ignore-duplicates' },
    body: JSON.stringify({
      target_type: targetType,
      target_id: targetId,
      topic_id: topicId,
      reporter_id: user.id,
      reason: reason
    })
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  return jsonResponse(201, { reported: true, id: item ? item.id : null }, noStore());
}

async function listReportsRoute(request, access, url) {
  const admin = await isAdminUser(access, request);
  if (!admin) return jsonResponse(403, { error: FORUM_ERRORS.notAdmin });
  const status = (url.searchParams.get('status') || 'open').trim();
  if (!['open', 'resolved', 'dismissed', 'all'].includes(status)) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const filter = status === 'all' ? '' : '&status=eq.' + status;
  const rows = await access.service(
    '/rest/v1/forum_reports?select=id,target_type,target_id,topic_id,reason,status,created_at' + filter +
    '&order=created_at.desc&limit=100'
  );
  return jsonResponse(200, { items: Array.isArray(rows) ? rows : [] }, noStore());
}

async function resolveReportRoute(request, access, id) {
  const admin = await isAdminUser(access, request);
  if (!admin) return jsonResponse(403, { error: FORUM_ERRORS.notAdmin });
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const fields = patchFields(parsed.body, ['status']);
  if (fields.error) return jsonResponse(400, { error: fields.error });
  if (!['resolved', 'dismissed'].includes(fields.value.status)) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const rows = await access.service('/rest/v1/forum_reports?id=eq.' + encodeURIComponent(id) + '&select=id,status', {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status: fields.value.status, resolved_at: new Date().toISOString() })
  });
  const item = Array.isArray(rows) ? rows[0] : null;
  if (!item) return jsonResponse(404, { error: FORUM_ERRORS.notFound });
  return jsonResponse(200, { report: item }, noStore());
}

/** تنبيهات العضو: آخر عشرين، وعدد غير المقروء. */
async function notificationsRoute(request, access) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  const rows = await access.service(
    '/rest/v1/forum_notifications?select=id,kind,topic_id,reply_id,actor_name,snippet,created_at,seen_at' +
    '&user_id=eq.' + encodeURIComponent(user.id) + '&order=created_at.desc&limit=20'
  );
  const items = (Array.isArray(rows) ? rows : []).map(function (row) {
    return {
      id: row.id,
      kind: row.kind,
      topicId: row.topic_id,
      replyId: row.reply_id || null,
      actorName: row.actor_name || '',
      snippet: row.snippet || '',
      createdAt: row.created_at || null,
      seen: Boolean(row.seen_at)
    };
  });
  return jsonResponse(200, { items: items, unseen: items.filter(function (item) { return !item.seen; }).length }, noStore());
}

async function seenNotificationsRoute(request, access) {
  const user = await access.authenticate(request);
  if (!user) return jsonResponse(401, { error: FORUM_ERRORS.signIn, code: 'signed_out' }, noStore());
  await access.service(
    '/rest/v1/forum_notifications?user_id=eq.' + encodeURIComponent(user.id) + '&seen_at=is.null',
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ seen_at: new Date().toISOString() })
    }
  );
  return jsonResponse(200, { seen: true }, noStore());
}

/** بحث المنتدى: عنوان أو نص، في المنشور وحده، بلا كشف أي شيء غير منشور. */
async function searchRoute(request, access, url) {
  const raw = String(url.searchParams.get('q') || '').trim();
  if (raw.length < 2) return jsonResponse(400, { error: FORUM_ERRORS.searchShort });
  if (raw.length > 60) return jsonResponse(400, { error: FORUM_ERRORS.searchShort });
  /* PostgREST يقرأ * و , كصياغة: نحيّدها حتى لا يتحول البحث إلى حقن في الاستعلام. */
  const term = raw.replace(/[%_*,()\\]/g, ' ').trim();
  if (term.length < 2) return jsonResponse(400, { error: FORUM_ERRORS.searchShort });
  const like = encodeURIComponent('*' + term + '*');
  const rows = await access.service(
    '/rest/v1/forum_topics?select=' + TOPIC_COLUMNS + '&status=eq.published' +
    '&or=(title.ilike.' + like + ',body.ilike.' + like + ')&order=last_activity_at.desc&limit=20'
  );
  const items = (Array.isArray(rows) ? rows : []).map(function (row) { return topicView(row, false); });
  return jsonResponse(200, { items: items, query: term }, noStore());
}

/** بحث المشرف عن حساب بالبريد داخل خدمة الحسابات، صفحة بصفحة. */
async function findUserByEmail(access, email) {
  const wanted = String(email || '').trim().toLowerCase();
  if (!wanted || !wanted.includes('@')) return null;
  for (let page = 1; page <= 10; page += 1) {
    const rows = await access.service('/auth/v1/admin/users?page=' + page + '&per_page=200');
    const users = rows && Array.isArray(rows.users) ? rows.users : [];
    const found = users.find(function (user) {
      return String(user && user.email || '').toLowerCase() === wanted;
    });
    if (found) return found;
    if (users.length < 200) return null;
  }
  return null;
}

/** أدوار المنتدى: عرض وتعيين. للمشرف وحده، والدور لا يمسّ صلاحيات لوحة الإدارة. */
async function adminProfilesRoute(request, access) {
  const admin = await isAdminUser(access, request);
  if (!admin) return jsonResponse(403, { error: FORUM_ERRORS.notAdmin });
  if (request.method === 'GET' || request.method === 'HEAD') {
    const rows = await access.service(
      '/rest/v1/forum_profiles?select=user_id,display_name,role,updated_at&order=updated_at.desc&limit=200'
    );
    return jsonResponse(200, { items: Array.isArray(rows) ? rows : [] }, noStore());
  }
  if (!isJson(request)) return jsonResponse(415, { error: FORUM_ERRORS.json });
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(400, { error: FORUM_ERRORS.badRequest });
  const body = parsed.body || {};
  if (Object.keys(body).some(function (key) { return !['email', 'role', 'displayName'].includes(key); })) {
    return jsonResponse(400, { error: FORUM_ERRORS.unknownField });
  }
  if (!FORUM_ROLES.includes(body.role)) return jsonResponse(400, { error: FORUM_ERRORS.roleInvalid });
  const user = await findUserByEmail(access, body.email);
  if (!user) return jsonResponse(404, { error: FORUM_ERRORS.noAccount });
  const existing = await profileFor(access, user.id).catch(function () { return null; });
  const name = existing && existing.displayName
    ? existing.displayName
    : displayName(body.displayName || '', user);
  await access.service('/rest/v1/forum_profiles?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      user_id: user.id,
      display_name: name,
      role: body.role,
      updated_at: new Date().toISOString()
    })
  });
  return jsonResponse(200, { user_id: user.id, displayName: name, role: body.role }, noStore());
}

export async function forumRoute(request, env, fetchImpl) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.pathname !== '/api/forum' && !url.pathname.startsWith('/api/forum/')) return null;
  const access = forumAccess(env, fetchImpl);
  if (!access) return jsonResponse(503, { error: FORUM_ERRORS.notConfigured }, noStore());

  const method = request.method;
  const read = ['GET', 'HEAD'].includes(method);
  const replyMatch = url.pathname.match(new RegExp('^/api/forum/topics/(' + UUID + ')/replies$', 'i'));
  const topicMatch = url.pathname.match(new RegExp('^/api/forum/topics/(' + UUID + ')$', 'i'));

  try {
    if (url.pathname === '/api/forum/me') {
      if (read) return await meRoute(request, access);
      if (method === 'PUT' || method === 'POST') return await saveMeRoute(request, access);
      return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD, PUT' });
    }

    if (url.pathname === '/api/forum/admin/profiles') {
      if (!['GET', 'HEAD', 'POST'].includes(method)) {
        return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD, POST' });
      }
      return await adminProfilesRoute(request, access);
    }

    if (url.pathname === '/api/forum/notifications') {
      if (!read) return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD' });
      return await notificationsRoute(request, access);
    }

    if (url.pathname === '/api/forum/notifications/seen') {
      if (method !== 'POST') return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'POST' });
      return await seenNotificationsRoute(request, access);
    }

    if (url.pathname === '/api/forum/search') {
      if (!read) return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD' });
      return await searchRoute(request, access, url);
    }

    if (url.pathname === '/api/forum/sections') {
      if (!read) return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD' });
      return await sectionsRoute(request, access);
    }

    if (url.pathname === '/api/forum/topics') {
      if (read) return await topicsListRoute(request, access, url);
      if (method === 'POST') return await createTopicRoute(request, access);
      return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD, POST' });
    }

    if (topicMatch) {
      if (read) {
        const admin = await access.authenticateAdmin(request).catch(function () { return null; });
        const viewer = admin || await access.authenticate(request).catch(function () { return null; });
        return await topicDetailRoute(request, access, topicMatch[1], Boolean(admin), viewer);
      }
      if (method === 'PATCH') return await editTopicRoute(request, access, topicMatch[1]);
      if (method === 'DELETE') return await deleteTopicRoute(request, access, topicMatch[1]);
      return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, HEAD, PATCH, DELETE' });
    }

    const moderateMatch = url.pathname.match(new RegExp('^/api/forum/topics/(' + UUID + ')/moderation$', 'i'));
    if (moderateMatch) {
      if (method !== 'POST') return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'POST' });
      return await moderateTopicRoute(request, access, moderateMatch[1]);
    }

    const replyMatchId = url.pathname.match(new RegExp('^/api/forum/replies/(' + UUID + ')$', 'i'));
    if (replyMatchId) {
      if (method === 'PATCH') return await editReplyRoute(request, access, replyMatchId[1]);
      if (method === 'DELETE') return await deleteReplyRoute(request, access, replyMatchId[1]);
      return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'PATCH, DELETE' });
    }

    if (url.pathname === '/api/forum/reports') {
      if (method === 'POST') return await createReportRoute(request, access);
      if (read) return await listReportsRoute(request, access, url);
      return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'GET, POST' });
    }

    const reportMatch = url.pathname.match(new RegExp('^/api/forum/reports/(' + UUID + ')$', 'i'));
    if (reportMatch) {
      if (method !== 'PATCH') return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'PATCH' });
      return await resolveReportRoute(request, access, reportMatch[1]);
    }

    if (replyMatch) {
      if (method !== 'POST') return jsonResponse(405, { error: FORUM_ERRORS.method }, { Allow: 'POST' });
      return await createReplyRoute(request, access, replyMatch[1]);
    }

    return jsonResponse(404, { error: FORUM_ERRORS.topicNotFound });
  } catch (error) {
    return jsonResponse(502, { error: FORUM_ERRORS.upstream }, noStore());
  }
}
