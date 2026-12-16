// المنتدى: القراءة للجميع، والكتابة للمسجلين، والمراجعة قبل النشر حيث يطلبها القسم.
// هذه الاختبارات تثبّت من يقرأ ماذا، ومن يكتب ماذا، ومتى يقف الطلب بلا نشر.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  forumApiRoute,
  cleanText,
  validateTitle,
  validateBody,
  validateDisplayName,
  statusForReview,
  pageFrom,
  threadView,
  postView,
  FORUM_ERRORS,
  TITLE_MAX,
  BODY_MAX
} from './forum.js';

const ORIGIN = 'https://hares.aboserag925.workers.dev';
const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ENV = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_PUBLISHABLE_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key'
};

const TOKENS = {
  'member-token': { id: 'user-1', email: 'member@example.test', user_metadata: { full_name: 'أبو عبد الله' } },
  'other-token': { id: 'user-2', email: 'other@example.test', user_metadata: {} },
  'mod-token': { id: 'mod-1', email: 'mod@example.test', user_metadata: { name: 'الشيخ إبراهيم' } },
  'admin-token': { id: 'admin-1', email: 'owner@example.test', user_metadata: {} }
};

const TABLES = {
  forum_groups: 'groups',
  forum_categories: 'categories',
  forum_profiles: 'profiles',
  forum_roles: 'roles',
  forum_threads: 'threads',
  forum_posts: 'posts',
  forum_moderation_log: 'log',
  forum_verifications: 'verifications',
  admin_users: 'admins'
};

function seed() {
  return {
    groups: [
      { id: 'g-open', slug: 'open-dialogue', title: 'منتدى الحوار المفتوح', summary: 'حوار', position: 1 },
      { id: 'g-doubts', slug: 'doubts', title: 'قسم الشبهات والردود', summary: 'شبهات', position: 2 }
    ],
    categories: [
      { id: 'c-rawafid', group_id: 'g-open', slug: 'rawafid', title: 'الروافض', summary: '', position: 1, review_required: false, read_only: false },
      { id: 'c-shubuhat', group_id: 'g-doubts', slug: 'shubuhat', title: 'الشبهات والردود', summary: '', position: 1, review_required: true, read_only: false },
      { id: 'c-closed', group_id: 'g-open', slug: 'nasara', title: 'النصارى', summary: '', position: 2, review_required: false, read_only: true }
    ],
    profiles: [{ user_id: 'user-2', display_name: 'أخ في الله', status: 'active' }],
    roles: [{ user_id: 'mod-1', role: 'moderator' }],
    admins: [{ user_id: 'admin-1' }],
    users: [
      { id: 'user-1', email: 'member@example.test' },
      { id: 'user-2', email: 'other@example.test' },
      { id: 'mod-1', email: 'mod@example.test' },
      { id: 'admin-1', email: 'owner@example.test' }
    ],
    threads: [
      { id: '11111111-1111-4111-8111-111111111111', category_id: 'c-rawafid', author_id: 'user-2', title: 'موضوع منشور', status: 'published', pinned: false, locked: false, posts_count: 1, created_at: '2026-12-01T10:00:00.000Z', last_activity_at: '2026-12-01T10:00:00.000Z' },
      { id: '22222222-2222-4222-8222-222222222222', category_id: 'c-shubuhat', author_id: 'user-1', title: 'موضوع معلّق', status: 'pending', pinned: false, locked: false, posts_count: 0, created_at: '2026-12-02T10:00:00.000Z', last_activity_at: '2026-12-02T10:00:00.000Z' },
      { id: '33333333-3333-4333-8333-333333333333', category_id: 'c-rawafid', author_id: 'user-2', title: 'موضوع مغلق', status: 'published', pinned: false, locked: true, posts_count: 1, created_at: '2026-12-03T10:00:00.000Z', last_activity_at: '2026-12-03T10:00:00.000Z' }
    ],
    posts: [
      { id: 'p-1', thread_id: '11111111-1111-4111-8111-111111111111', author_id: 'user-2', body: 'أول مشاركة', status: 'published', created_at: '2026-12-01T10:00:00.000Z' },
      { id: 'p-2', thread_id: '11111111-1111-4111-8111-111111111111', author_id: 'user-1', body: 'رد معلّق', status: 'pending', created_at: '2026-12-01T11:00:00.000Z' },
      { id: 'p-3', thread_id: '22222222-2222-4222-8222-222222222222', author_id: 'user-1', body: 'مشاركة أولى معلّقة', status: 'pending', created_at: '2026-12-02T10:00:00.000Z' },
      { id: 'p-4', thread_id: '33333333-3333-4333-8333-333333333333', author_id: 'user-2', body: 'في موضوع مغلق', status: 'published', created_at: '2026-12-03T10:00:00.000Z' }
    ],
    verifications: [
      { id: 'v-1', title: 'تخريج حديث', scope: 'hadith', reviewer_name: 'الشيخ إبراهيم', verdict: 'verified', summary: 'ثابت', verified_at: '2026-12-05T09:00:00.000Z', thread_id: null, status: 'published' }
    ],
    log: []
  };
}

function filtered(rows, search) {
  const params = new URLSearchParams(search);
  let out = rows.slice();
  params.forEach((value, key) => {
    if (['select', 'order', 'limit', 'offset'].includes(key)) return;
    if (value.startsWith('eq.')) {
      const wanted = value.slice(3);
      out = out.filter((row) => String(row[key]) === wanted);
    } else if (value.startsWith('in.(')) {
      const list = value.slice(4, -1).split(',').map((item) => item.replace(/^"|"$/g, ''));
      out = out.filter((row) => list.includes(String(row[key])));
    } else if (value.startsWith('gte.')) {
      const wanted = value.slice(4);
      out = out.filter((row) => String(row[key] || '') >= wanted);
    }
  });
  const order = params.get('order');
  if (order) {
    const [field, direction] = order.split('.');
    out.sort((left, right) => String(left[field] || '').localeCompare(String(right[field] || '')) * (direction === 'desc' ? -1 : 1));
  }
  const limit = Number(params.get('limit'));
  if (Number.isFinite(limit) && limit > 0) out = out.slice(0, limit);
  return out;
}

function makeFake(overrides) {
  const db = { ...seed(), ...(overrides || {}) };
  const calls = [];
  let counter = 0;

  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const method = ((init && init.method) || 'GET').toUpperCase();
    const headers = new Headers((init && init.headers) || {});
    const body = init && init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path: target.pathname + target.search, body });
    const reply = (status, payload) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload)
    });
    if (target.hostname !== 'uzepglfimareggswjzlf.supabase.co') return reply(500, {});
    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (target.pathname === '/auth/v1/admin/users') return reply(200, { users: db.users });
    const key = TABLES[target.pathname.replace('/rest/v1/', '')];
    if (!key) return reply(404, {});
    const rows = db[key];
    if (method === 'GET') return reply(200, filtered(rows, target.search));
    if (method === 'POST') {
      const row = { ...body };
      if (!row.id) { counter += 1; row.id = 'new-' + counter; }
      if (key === 'profiles' && rows.some((item) => item.user_id === row.user_id)) {
        return reply(201, []);
      }
      rows.push(row);
      return reply(201, [row]);
    }
    if (method === 'PATCH') {
      filtered(rows, target.search).forEach((row) => Object.assign(row, body));
      return reply(204, null);
    }
    if (method === 'DELETE') {
      const doomed = new Set(filtered(rows, target.search));
      db[key] = rows.filter((row) => !doomed.has(row));
      return reply(204, null);
    }
    return reply(405, {});
  }

  return { fetchImpl, db, calls };
}

function call(path, options) {
  const opts = options || {};
  const headers = {};
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(ORIGIN + path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
}

async function json(response) {
  assert.ok(response, 'expected a response');
  return response.json();
}

/* ---------- النصوص والأسماء ---------- */

test('clean text drops control characters, collapses blank runs and caps the length', () => {
  assert.equal(cleanText('  سطر\r\nثانٍ  ', 100), 'سطر\nثانٍ');
  assert.equal(cleanText('أ\n\n\n\nب', 100), 'أ\n\nب');
  assert.equal(cleanText('نص\u0007مخفي', 100), 'نصمخفي');
  assert.equal(cleanText('ط'.repeat(50), 10).length, 10);
  assert.equal(cleanText(null, 10), '');
});

test('a title and a body are accepted only inside their limits', () => {
  assert.equal(validateTitle('شبه'), null);
  assert.equal(validateTitle('شبهة حول الغدير'), 'شبهة حول الغدير');
  assert.equal(validateTitle('ط'.repeat(TITLE_MAX + 20)).length, TITLE_MAX);
  assert.equal(validateBody(' '), null);
  assert.equal(validateBody('رد'), 'رد');
  assert.equal(validateBody('ط'.repeat(BODY_MAX + 20)).length, BODY_MAX);
});

test('a display name cannot carry an email or a long number', () => {
  assert.equal(validateDisplayName('أ'), null);
  assert.equal(validateDisplayName('أبو عبد الله'), 'أبو عبد الله');
  assert.equal(validateDisplayName('name@example.test'), null);
  assert.equal(validateDisplayName('أحمد 01234567890'), null);
});

test('review setting decides the status a new item starts with', () => {
  assert.equal(statusForReview(true), 'pending');
  assert.equal(statusForReview(false), 'published');
  assert.equal(pageFrom('3'), 3);
  assert.equal(pageFrom('0'), 1);
  assert.equal(pageFrom('abc'), 1);
});

test('thread and post views never expose the author id', () => {
  const names = new Map([['user-2', 'أخ في الله']]);
  const thread = threadView({ id: 't1', author_id: 'user-2', title: 'عنوان', posts_count: 2 }, names);
  assert.equal(thread.author, 'أخ في الله');
  assert.equal(thread.replies, 2);
  assert.equal('author_id' in thread, false);
  const mine = postView({ id: 'p1', author_id: 'user-1', body: 'نص' }, names, { user_id: 'user-1' });
  assert.equal(mine.mine, true);
  const other = postView({ id: 'p1', author_id: 'user-1', body: 'نص' }, names, { user_id: 'user-9' });
  assert.equal(other.mine, false);
});

/* ---------- القراءة العامة ---------- */

test('a visitor reads the sections and only published threads', async () => {
  const fake = makeFake();
  const overview = await json(await forumApiRoute(call('/api/forum/overview'), ENV, fake.fetchImpl));
  assert.equal(overview.viewer.signed_in, false);
  assert.equal(overview.groups.length, 2);
  assert.equal(overview.latest.some((thread) => thread.status === 'pending'), false);
  assert.equal(overview.latest.length, 2);

  const category = await json(await forumApiRoute(call('/api/forum/category/rawafid'), ENV, fake.fetchImpl));
  assert.equal(category.threads.length, 2);
  assert.equal(category.threads.every((thread) => thread.status === 'published'), true);
});

test('a visitor never sees a pending thread, its author does', async () => {
  const fake = makeFake();
  const hidden = await forumApiRoute(call('/api/forum/thread/22222222-2222-4222-8222-222222222222'), ENV, fake.fetchImpl);
  assert.equal(hidden.status, 404);
  const body = await hidden.json();
  assert.equal(body.error, FORUM_ERRORS.notFound);

  const mine = await json(await forumApiRoute(call('/api/forum/thread/22222222-2222-4222-8222-222222222222', { token: 'member-token' }), ENV, fake.fetchImpl));
  assert.equal(mine.thread.status, 'pending');
  assert.equal(mine.posts.length, 1);
  assert.equal(mine.posts[0].mine, true);
});

test('pending replies stay hidden from the public and show to the reviewer', async () => {
  const fake = makeFake();
  const anonymous = await json(await forumApiRoute(call('/api/forum/thread/11111111-1111-4111-8111-111111111111'), ENV, fake.fetchImpl));
  assert.deepEqual(anonymous.posts.map((post) => post.id), ['p-1']);

  const moderator = await json(await forumApiRoute(call('/api/forum/thread/11111111-1111-4111-8111-111111111111', { token: 'mod-token' }), ENV, fake.fetchImpl));
  assert.deepEqual(moderator.posts.map((post) => post.id), ['p-1', 'p-2']);
  assert.equal(moderator.viewer.can_review, true);
});

/* ---------- الكتابة ---------- */

test('writing needs a session: a visitor is refused before anything is created', async () => {
  const fake = makeFake();
  const response = await forumApiRoute(call('/api/forum/threads', { method: 'POST', body: { category: 'rawafid', title: 'عنوان', body: 'نص' } }), ENV, fake.fetchImpl);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, FORUM_ERRORS.signIn);
  assert.equal(fake.db.threads.length, 3);
});

test('a new thread in a review section waits, and publishes in an open section', async () => {
  const fake = makeFake();
  const pending = await json(await forumApiRoute(
    call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'shubuhat', title: 'شبهة جديدة', body: 'تفصيل الشبهة' } }),
    ENV, fake.fetchImpl
  ));
  assert.equal(pending.status, 'pending');
  assert.equal(fake.db.threads.find((row) => row.id === pending.thread_id).status, 'pending');
  assert.equal(fake.db.posts.filter((row) => row.thread_id === pending.thread_id)[0].status, 'pending');

  const published = await json(await forumApiRoute(
    call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'rawafid', title: 'موضوع مفتوح', body: 'نص الموضوع' } }),
    ENV, fake.fetchImpl
  ));
  assert.equal(published.status, 'published');
});

test('bad input and closed sections are refused with a clear reason', async () => {
  const fake = makeFake();
  const shortTitle = await forumApiRoute(call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'rawafid', title: 'لا', body: 'نص' } }), ENV, fake.fetchImpl);
  assert.equal(shortTitle.status, 400);
  assert.equal((await shortTitle.json()).error, FORUM_ERRORS.title);

  const emptyBody = await forumApiRoute(call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'rawafid', title: 'عنوان صالح', body: '' } }), ENV, fake.fetchImpl);
  assert.equal(emptyBody.status, 400);

  const closed = await forumApiRoute(call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'nasara', title: 'عنوان صالح', body: 'نص' } }), ENV, fake.fetchImpl);
  assert.equal(closed.status, 403);
  assert.equal((await closed.json()).error, FORUM_ERRORS.readOnly);

  const unknown = await forumApiRoute(call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'nothing', title: 'عنوان صالح', body: 'نص' } }), ENV, fake.fetchImpl);
  assert.equal(unknown.status, 404);
});

test('a locked thread refuses replies and a pending one only accepts its reviewer', async () => {
  const fake = makeFake();
  const locked = await forumApiRoute(call('/api/forum/threads/33333333-3333-4333-8333-333333333333/posts', { method: 'POST', token: 'member-token', body: { body: 'رد' } }), ENV, fake.fetchImpl);
  assert.equal(locked.status, 409);
  assert.equal((await locked.json()).error, FORUM_ERRORS.locked);

  const pendingThread = await forumApiRoute(call('/api/forum/threads/22222222-2222-4222-8222-222222222222/posts', { method: 'POST', token: 'member-token', body: { body: 'رد' } }), ENV, fake.fetchImpl);
  assert.equal(pendingThread.status, 409);
  assert.equal((await pendingThread.json()).error, FORUM_ERRORS.pendingThread);

  const reviewer = await forumApiRoute(call('/api/forum/threads/22222222-2222-4222-8222-222222222222/posts', { method: 'POST', token: 'mod-token', body: { body: 'ملاحظة المشرف' } }), ENV, fake.fetchImpl);
  assert.equal(reviewer.status, 201);
});

test('the daily cap stops a flood of posts', async () => {
  const flood = [];
  for (let index = 0; index < 40; index += 1) {
    flood.push({
      id: 'flood-' + index,
      thread_id: '11111111-1111-4111-8111-111111111111',
      author_id: 'user-1',
      body: 'نص',
      status: 'published',
      created_at: new Date().toISOString()
    });
  }
  const fake = makeFake({ posts: [...seed().posts, ...flood] });
  const response = await forumApiRoute(call('/api/forum/threads', { method: 'POST', token: 'member-token', body: { category: 'rawafid', title: 'عنوان صالح', body: 'نص' } }), ENV, fake.fetchImpl);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error, FORUM_ERRORS.rateLimit);
});

/* ---------- المراجعة ---------- */

test('the review queue is closed to members and open to reviewers', async () => {
  const fake = makeFake();
  const member = await forumApiRoute(call('/api/forum/mod/queue', { token: 'member-token' }), ENV, fake.fetchImpl);
  assert.equal(member.status, 403);
  const moderator = await json(await forumApiRoute(call('/api/forum/mod/queue', { token: 'mod-token' }), ENV, fake.fetchImpl));
  assert.deepEqual(moderator.threads.map((row) => row.id), ['22222222-2222-4222-8222-222222222222']);
  assert.deepEqual(moderator.posts.map((row) => row.id), ['p-2', 'p-3']);
  assert.equal(moderator.can_manage_settings, false);
});

test('approving a thread publishes it with its first post and records who did it', async () => {
  const fake = makeFake();
  const response = await json(await forumApiRoute(
    call('/api/forum/mod/review', { method: 'POST', token: 'mod-token', body: { kind: 'thread', id: '22222222-2222-4222-8222-222222222222', decision: 'approve' } }),
    ENV, fake.fetchImpl
  ));
  assert.equal(response.status, 'published');
  const thread = fake.db.threads.find((row) => row.id === '22222222-2222-4222-8222-222222222222');
  assert.equal(thread.status, 'published');
  assert.equal(thread.reviewed_by, 'mod-1');
  assert.equal(fake.db.posts.find((row) => row.id === 'p-3').status, 'published');
  assert.equal(fake.db.posts.find((row) => row.id === 'p-2').status, 'pending', 'other people\'s replies keep their own decision');
  assert.equal(fake.db.log.at(-1).action, 'approve');
  assert.equal(fake.db.log.at(-1).actor_id, 'mod-1');
});

test('rejecting a reply keeps it off the page and writes the note to the log', async () => {
  const fake = makeFake();
  await forumApiRoute(
    call('/api/forum/mod/review', { method: 'POST', token: 'mod-token', body: { kind: 'post', id: 'p-2', decision: 'reject', note: 'بلا دليل' } }),
    ENV, fake.fetchImpl
  );
  assert.equal(fake.db.posts.find((row) => row.id === 'p-2').status, 'rejected');
  assert.equal(fake.db.log.at(-1).note, 'بلا دليل');
  const page = await json(await forumApiRoute(call('/api/forum/thread/11111111-1111-4111-8111-111111111111'), ENV, fake.fetchImpl));
  assert.deepEqual(page.posts.map((post) => post.id), ['p-1']);
});

test('a decision must name a kind, an id and a real decision', async () => {
  const fake = makeFake();
  const response = await forumApiRoute(
    call('/api/forum/mod/review', { method: 'POST', token: 'mod-token', body: { kind: 'thread', id: '22222222-2222-4222-8222-222222222222', decision: 'delete' } }),
    ENV, fake.fetchImpl
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, FORUM_ERRORS.decision);
});

test('pinning and locking a thread is a reviewer action', async () => {
  const fake = makeFake();
  const refused = await forumApiRoute(call('/api/forum/mod/thread-state', { method: 'POST', token: 'member-token', body: { id: '11111111-1111-4111-8111-111111111111', pinned: true } }), ENV, fake.fetchImpl);
  assert.equal(refused.status, 403);
  await forumApiRoute(call('/api/forum/mod/thread-state', { method: 'POST', token: 'mod-token', body: { id: '11111111-1111-4111-8111-111111111111', pinned: true, locked: true } }), ENV, fake.fetchImpl);
  const thread = fake.db.threads.find((row) => row.id === '11111111-1111-4111-8111-111111111111');
  assert.equal(thread.pinned, true);
  assert.equal(thread.locked, true);
});

test('only an admin changes a section review setting, and the change is logged', async () => {
  const fake = makeFake();
  const moderator = await forumApiRoute(call('/api/forum/mod/settings', { method: 'POST', token: 'mod-token', body: { category: 'rawafid', review_required: true } }), ENV, fake.fetchImpl);
  assert.equal(moderator.status, 403);
  const admin = await forumApiRoute(call('/api/forum/mod/settings', { method: 'POST', token: 'admin-token', body: { category: 'rawafid', review_required: true } }), ENV, fake.fetchImpl);
  assert.equal(admin.status, 200);
  assert.equal(fake.db.categories.find((row) => row.slug === 'rawafid').review_required, true);
  assert.equal(fake.db.log.at(-1).action, 'settings');
});

test('an admin grants a moderator role by the account email, and a stranger email is refused', async () => {
  const fake = makeFake();
  const granted = await forumApiRoute(call('/api/forum/mod/roles', { method: 'POST', token: 'admin-token', body: { email: 'other@example.test', role: 'moderator' } }), ENV, fake.fetchImpl);
  assert.equal(granted.status, 200);
  const row = fake.db.roles.find((item) => item.user_id === 'user-2');
  assert.equal(row.role, 'moderator');
  assert.equal(row.granted_by, 'admin-1');

  const unknown = await forumApiRoute(call('/api/forum/mod/roles', { method: 'POST', token: 'admin-token', body: { email: 'nobody@example.test', role: 'moderator' } }), ENV, fake.fetchImpl);
  assert.equal(unknown.status, 404);
});

test('a member of admin_users counts as a forum admin without a forum_roles row', async () => {
  const fake = makeFake();
  const queue = await json(await forumApiRoute(call('/api/forum/mod/queue', { token: 'admin-token' }), ENV, fake.fetchImpl));
  assert.equal(queue.viewer.role, 'admin');
  assert.equal(queue.can_manage_settings, true);
});

test('an unknown forum path answers with the forum not-found, not a crash', async () => {
  const fake = makeFake();
  const response = await forumApiRoute(call('/api/forum/nothing-here'), ENV, fake.fetchImpl);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).code, 'not_found');
});

test('without Supabase configuration the forum says so instead of half-working', async () => {
  const fake = makeFake();
  const response = await forumApiRoute(call('/api/forum/overview'), { DEPLOYMENT_ENV: 'production' }, fake.fetchImpl);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, FORUM_ERRORS.notConfigured);
});

test('paths outside the forum are left to the rest of the worker', async () => {
  const fake = makeFake();
  assert.equal(await forumApiRoute(call('/api/member/me'), ENV, fake.fetchImpl), null);
  assert.equal(await forumApiRoute(call('/api/forumx/overview'), ENV, fake.fetchImpl), null);
});
