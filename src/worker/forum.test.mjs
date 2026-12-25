import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FORUM_SECTIONS,
  canWriteSection,
  authorNameFor,
  FORUM_LIMITS,
  countBySection,
  displayName,
  forumRoute,
  topicView,
  validateReply,
  validateTopic
} from './forum.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ENV = {
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key'
};
const TOPIC_ID = '123e4567-e89b-42d3-a456-426614174000';
const USER = { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', user_metadata: { full_name: 'أبو عبد الله' } };

function json(payload, status) {
  return new Response(JSON.stringify(payload), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
}

/* PostgREST يعيد فقط الأعمدة المكتوبة في select. الـmock لازم يسقط الباقي في القراءات
   مثل PostgREST تمامًا، وإلا أي حارس على عمود ساقط من select ينجح في الاختبار وهو ميت في الإنتاج. */
function projected(rows, search) {
  const select = new URLSearchParams(search).get('select');
  if (!select || !Array.isArray(rows)) return rows;
  const columns = select.split(',');
  return rows.map(function (row) {
    const picked = {};
    columns.forEach(function (column) {
      if (row && Object.prototype.hasOwnProperty.call(row, column)) picked[column] = row[column];
    });
    return picked;
  });
}

/* شبكة وهمية: كل نداء يُسجَّل، والرد يُبنى من الحالة التي يضعها الاختبار. */
function world(options) {
  const opts = options || {};
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    const parsed = new URL(target);
    const method = ((init && init.method) || 'GET').toUpperCase();
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ path: parsed.pathname, search: parsed.search, method, body, headers: (init && init.headers) || {} });

    if (parsed.pathname === '/auth/v1/user') {
      return opts.user === null ? new Response('{}', { status: 401 }) : json(opts.user || USER);
    }
    if (parsed.pathname === '/rest/v1/forum_profiles') {
      if (method === 'POST' && opts.profileNameTaken) return json({ code: '23505', message: 'duplicate key value' }, 409);
      if (method === 'POST') return json([{ user_id: body.user_id, display_name: body.display_name, role: 'member' }]);
      if (parsed.search.includes('display_name=ilike.')) return json(opts.nameHeldBy ? [{ user_id: opts.nameHeldBy }] : []);
      return json(opts.profile ? [opts.profile] : []);
    }
    if (parsed.pathname === '/auth/v1/admin/users') {
      const accounts = opts.accounts || [{ id: USER.id, email: 'member@example.com', user_metadata: { full_name: 'أبو عبد الله' } }];
      return json({ users: accounts });
    }
    if (parsed.pathname === '/rest/v1/admin_users') {
      return json(opts.admin ? [{ user_id: USER.id }] : []);
    }
    if (parsed.pathname === '/rest/v1/forum_notifications') {
      if (method === 'POST') return json(null, 201);
      if (method === 'PATCH') return json(null, 200);
      return json(opts.notifications || []);
    }
    if (parsed.pathname === '/rest/v1/forum_reports') {
      if (method === 'POST') return json([{ id: TOPIC_ID, created_at: '2026-12-21T02:00:00Z' }]);
      if (method === 'PATCH') return json([{ id: TOPIC_ID, status: (body && body.status) || 'resolved' }]);
      return json(opts.reports || []);
    }
    if (parsed.pathname === '/rest/v1/forum_topics') {
      if (method === 'PATCH') return json([{ id: TOPIC_ID, section: 'dawah', title: 'عنوان معدّل', body: 'نص معدّل', author_id: USER.id, status: 'published', reply_count: 0, pinned: Boolean(body.pinned), locked: Boolean(body.locked), created_at: '2026-12-21T00:00:00Z', last_activity_at: '2026-12-21T00:00:00Z' }]);
      if (method === 'DELETE') return json(null, 200);
      if (method === 'POST') {
        return json([{
          id: TOPIC_ID,
          section: body.section,
          title: body.title,
          body: body.body,
          author_id: body.author_id,
          author_name: body.author_name,
          reply_count: 0,
          created_at: '2026-12-21T00:00:00Z',
          last_activity_at: '2026-12-21T00:00:00Z'
        }]);
      }
      return json(projected(opts.topics || [], parsed.search));
    }
    if (parsed.pathname === '/rest/v1/forum_replies') {
      if (method === 'PATCH') return json([{ id: TOPIC_ID, author_name: 'سالم', body: body.body, created_at: '2026-12-21T01:00:00Z', edited_at: '2026-12-21T02:00:00Z' }]);
      if (method === 'DELETE') return json(null, 200);
      if (method === 'POST') {
        return json([{
          id: TOPIC_ID,
          author_id: body.author_id,
          author_name: body.author_name,
          body: body.body,
          created_at: '2026-12-21T01:00:00Z'
        }]);
      }
      return json(projected(opts.replies || [], parsed.search));
    }
    return new Response('not found', { status: 404 });
  };
  return { calls, fetchImpl };
}

function request(method, path, body, token) {
  const init = { method, headers: { Origin: ORIGIN } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(body);
  }
  if (token) init.headers.Authorization = 'Bearer ' + token;
  return new Request(ORIGIN + path, init);
}

test('the nine sections are the ones the sheikh asked for, and only شبهات is admin-only', () => {
  assert.equal(FORUM_SECTIONS.length, 9);
  assert.deepEqual(FORUM_SECTIONS.map((entry) => entry.slug), [
    'nukraniyun', 'rawafid', 'ahbash', 'sufiyya', 'ashaira', 'ilhad', 'nasara', 'shubuhat', 'dawah'
  ]);
  const adminOnly = FORUM_SECTIONS.filter((entry) => entry.write === 'admins').map((entry) => entry.slug);
  assert.deepEqual(adminOnly, ['shubuhat']);
});

test('every section slug is allowed by the database check constraint', () => {
  const migration = fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261221090000_forum.sql'), 'utf8');
  for (const section of FORUM_SECTIONS) {
    assert.ok(migration.includes("'" + section.slug + "'"), section.slug + ' is missing from the migration');
  }
  assert.match(migration, /revoke all on public\.forum_topics from public, anon, authenticated/i);
  assert.match(migration, /revoke all on public\.forum_replies from public, anon, authenticated/i);
  assert.match(migration, /grant select, insert, update, delete on public\.forum_topics to service_role/i);
  assert.match(migration, /set search_path = ''/i);
});

test('sections response counts published topics per section and never exposes writers', async () => {
  const w = world({
    topics: [
      { section: 'rawafid', last_activity_at: '2026-12-20T10:00:00Z' },
      { section: 'rawafid', last_activity_at: '2026-12-21T10:00:00Z' },
      { section: 'dawah', last_activity_at: '2026-12-19T10:00:00Z' }
    ]
  });
  const response = await forumRoute(request('GET', '/api/forum/sections'), ENV, w.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sections.length, 9);
  const rawafid = body.sections.find((entry) => entry.slug === 'rawafid');
  assert.equal(rawafid.topicCount, 2);
  assert.equal(rawafid.lastActivityAt, '2026-12-21T10:00:00Z');
  assert.equal(rawafid.writableBy, 'members');
  assert.equal(body.sections.find((entry) => entry.slug === 'shubuhat').writableBy, 'admins');
  assert.ok(w.calls.every((call) => !/author_id/.test(call.search)), 'the writer id is never requested for the sections list');
  assert.equal(body.totals.topics, 3);
  assert.equal(body.totals.replies, 0);
  assert.equal(rawafid.replyCount, 0);
  assert.equal(rawafid.lastTopic.at, '2026-12-21T10:00:00Z');
  assert.equal('author_id' in rawafid, false);
});

test('the topic list asks for published rows of one section, newest activity first', async () => {
  const w = world({ topics: [{ id: TOPIC_ID, section: 'ilhad', title: 'سؤال', author_name: 'سالم', reply_count: 3, created_at: '2026-12-20T00:00:00Z', last_activity_at: '2026-12-21T00:00:00Z', body: 'نص', author_id: USER.id }] });
  const response = await forumRoute(request('GET', '/api/forum/topics?section=ilhad'), ENV, w.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].body, undefined, 'the list must not carry the full body');
  const listCall = w.calls.find((call) => call.path === '/rest/v1/forum_topics');
  assert.match(listCall.search, /status=eq\.published/);
  assert.match(listCall.search, /section=eq\.ilhad/);
  assert.match(listCall.search, /order=last_activity_at\.desc/);
});

test('an unknown section is refused instead of returning an empty list', async () => {
  const w = world();
  const response = await forumRoute(request('GET', '/api/forum/topics?section=unknown'), ENV, w.fetchImpl);
  assert.equal(response.status, 400);
});

test('a topic page returns its replies in order and hides unpublished topics from visitors', async () => {
  const w = world({
    topics: [{ id: TOPIC_ID, section: 'dawah', title: 'عنوان الموضوع', author_name: 'سالم', reply_count: 1, created_at: '2026-12-20T00:00:00Z', last_activity_at: '2026-12-21T00:00:00Z', body: 'نص الموضوع كامل', author_id: USER.id, status: 'published' }],
    replies: [{ id: TOPIC_ID, author_name: 'عبد الله', body: 'رد', created_at: '2026-12-21T00:00:00Z' }]
  });
  const response = await forumRoute(request('GET', '/api/forum/topics/' + TOPIC_ID), ENV, w.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.topic.body, 'نص الموضوع كامل');
  assert.equal(body.replies.length, 1);
  assert.equal(body.topic.authorId, undefined, 'the writer id never leaves the server');

  const hidden = world({
    topics: [{ id: TOPIC_ID, section: 'dawah', title: 'عنوان الموضوع', author_name: 'سالم', body: 'نص', status: 'pending' }]
  });
  const denied = await forumRoute(request('GET', '/api/forum/topics/' + TOPIC_ID), ENV, hidden.fetchImpl);
  assert.equal(denied.status, 404);
});

test('an unpublished topic is not readable publicly even signed-in, and stays readable for a supervisor', async () => {
  for (const status of ['pending', 'hidden']) {
    const row = [{ id: TOPIC_ID, section: 'dawah', title: 'تحت المراجعة', author_name: 'سالم', body: 'نص لم يُنشر بعد', status: status }];

    const visitor = world({ topics: row });
    const denied = await forumRoute(request('GET', '/api/forum/topics/' + TOPIC_ID), ENV, visitor.fetchImpl);
    assert.equal(denied.status, 404, 'a visitor never reads a ' + status + ' topic');
    const detailCall = visitor.calls.find((call) => call.path === '/rest/v1/forum_topics');
    assert.match(detailCall.search, /select=[^&]*status/, 'if select drops status, PostgREST drops it from the row and the guard is dead');

    const member = world({ topics: row });
    const deniedMember = await forumRoute(request('GET', '/api/forum/topics/' + TOPIC_ID, undefined, 'session-token'), ENV, member.fetchImpl);
    assert.equal(deniedMember.status, 404, 'a signed-in member never reads a ' + status + ' topic');

    const supervisor = world({ topics: row, admin: true });
    const allowed = await forumRoute(request('GET', '/api/forum/topics/' + TOPIC_ID, undefined, 'session-token'), ENV, supervisor.fetchImpl);
    assert.equal(allowed.status, 200, 'the supervisor reviews unpublished topics by design');
    const body = await allowed.json();
    assert.equal(body.topic.title, 'تحت المراجعة');
    assert.equal(body.canModerate, true);
  }
});

test('writing needs a signed-in account: no token is refused before anything is written', async () => {
  const w = world({ user: null });
  const response = await forumRoute(request('POST', '/api/forum/topics', { section: 'dawah', title: 'عنوان موضوع', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }), ENV, w.fetchImpl);
  assert.equal(response.status, 401);
  assert.equal(w.calls.some((call) => call.method === 'POST'), false);
});

test('a signed-in member writes a topic with the name from the account', async () => {
  const w = world();
  const response = await forumRoute(
    request('POST', '/api/forum/topics', { section: 'rawafid', title: 'عنوان موضوع', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }, 'session-token'),
    ENV,
    w.fetchImpl
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.topic.authorName, 'أبو عبد الله');
  const insert = w.calls.find((call) => call.method === 'POST');
  assert.equal(insert.body.author_id, USER.id);
  assert.equal(insert.body.status, 'published');
  const authCall = w.calls.find((call) => call.path === '/auth/v1/user');
  assert.equal(authCall.headers.Authorization, 'Bearer session-token');
});

test('the شبهات section is written by supervisors only', async () => {
  const visitor = world({ admin: false });
  const refused = await forumRoute(
    request('POST', '/api/forum/topics', { section: 'shubuhat', title: 'شبهة وردها', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }, 'session-token'),
    ENV,
    visitor.fetchImpl
  );
  assert.equal(refused.status, 403);
  assert.equal(visitor.calls.some((call) => call.method === 'POST'), false);

  const supervisor = world({ admin: true });
  const accepted = await forumRoute(
    request('POST', '/api/forum/topics', { section: 'shubuhat', title: 'شبهة وردها', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }, 'session-token'),
    ENV,
    supervisor.fetchImpl
  );
  assert.equal(accepted.status, 201);
});

test('a reply is written only on a published topic, and the topic id is the one asked for', async () => {
  const w = world({ topics: [{ id: TOPIC_ID, section: 'nasara', status: 'published' }] });
  const response = await forumRoute(
    request('POST', '/api/forum/topics/' + TOPIC_ID + '/replies', { body: 'رد موجز' }, 'session-token'),
    ENV,
    w.fetchImpl
  );
  assert.equal(response.status, 201);
  const insert = w.calls.find((call) => call.method === 'POST');
  assert.equal(insert.body.topic_id, TOPIC_ID);

  const missing = world({ topics: [] });
  const refused = await forumRoute(
    request('POST', '/api/forum/topics/' + TOPIC_ID + '/replies', { body: 'رد موجز' }, 'session-token'),
    ENV,
    missing.fetchImpl
  );
  assert.equal(refused.status, 404);
});

test('the hourly limit stops a flood and names the reason', async () => {
  const flood = [];
  for (let index = 0; index < FORUM_LIMITS.topicsPerHour; index += 1) flood.push({ id: TOPIC_ID });
  const w = world();
  const original = w.fetchImpl;
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/rest/v1/forum_topics?select=id&author_id=eq.')) return json(flood);
    return original(url, init);
  };
  const response = await forumRoute(
    request('POST', '/api/forum/topics', { section: 'dawah', title: 'عنوان موضوع', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }, 'session-token'),
    ENV,
    fetchImpl
  );
  assert.equal(response.status, 429);
});

test('validation keeps unknown fields, short titles and short bodies out', () => {
  assert.match(validateTopic({ section: 'dawah', title: 'عنوان موضوع', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.', extra: 1 }).error, /غير معروفة/);
  assert.match(validateTopic({ section: 'dawah', title: 'قصير', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }).error, /عنوان/);
  assert.match(validateTopic({ section: 'dawah', title: 'عنوان موضوع', body: 'قصير' }).error, /نص الموضوع/);
  assert.match(validateTopic({ section: 'unknown', title: 'عنوان موضوع', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.' }).error, /القسم/);
  assert.match(validateReply({ body: '' }).error, /الرد/);
  assert.match(validateReply({ body: 'رد', authorName: '<script>' }).error, /الاسم/);
  assert.equal(validateReply({ body: 'رد' }).error, undefined);
});

test('the display name falls back to the account name and then to a neutral label', () => {
  assert.equal(displayName('سالم', USER), 'سالم');
  assert.equal(displayName('', USER), 'أبو عبد الله');
  assert.equal(displayName('', { id: USER.id, user_metadata: {} }), 'عضو من أهل الأثر');
  assert.equal(displayName('  ', null), 'عضو من أهل الأثر');
});

test('counts and views are built from known fields only', () => {
  const counts = countBySection([{ section: 'dawah' }, { section: 'dawah' }, { section: 'other' }, null]);
  assert.equal(counts.dawah, 2);
  assert.equal(counts.ilhad, 0);
  const view = topicView({ id: TOPIC_ID, section: 'dawah', title: 'عنوان', author_name: 'سالم', reply_count: '2', created_at: 'x', last_activity_at: 'y', author_id: USER.id, status: 'published' }, true);
  assert.deepEqual(Object.keys(view).sort(), ['authorName', 'body', 'createdAt', 'editedAt', 'id', 'lastActivityAt', 'locked', 'pinned', 'replyCount', 'section', 'title']);
  assert.equal(view.replyCount, 2);
});

test('an unconfigured worker answers 503 instead of pretending the forum is empty', async () => {
  const w = world();
  const response = await forumRoute(request('GET', '/api/forum/sections'), {}, w.fetchImpl);
  assert.equal(response.status, 503);
  assert.equal(w.calls.length, 0);
});

test('other routes are left alone', async () => {
  const w = world();
  assert.equal(await forumRoute(request('GET', '/api/answered-questions'), ENV, w.fetchImpl), null);
});

test('roles decide who writes in the shubuhat section: member no, debater and editor yes, supervisor always', () => {
  const shubuhat = FORUM_SECTIONS.find((entry) => entry.slug === 'shubuhat');
  const open = FORUM_SECTIONS.find((entry) => entry.slug === 'dawah');
  assert.equal(canWriteSection(shubuhat, false, 'member'), false);
  assert.equal(canWriteSection(shubuhat, false, 'debater'), true);
  assert.equal(canWriteSection(shubuhat, false, 'editor'), true);
  assert.equal(canWriteSection(shubuhat, true, 'member'), true);
  assert.equal(canWriteSection(open, false, 'member'), true);
});

test('a permanent name on the profile wins over the name typed with the post', () => {
  assert.equal(authorNameFor({ displayName: 'سالم الحسني', role: 'member' }, 'اسم مؤقت', USER), 'سالم الحسني');
  assert.equal(authorNameFor(null, 'اسم مؤقت', USER), 'اسم مؤقت');
  assert.equal(authorNameFor(null, '', USER), 'أبو عبد الله');
});

test('the member card needs a session and saving a name validates it', async () => {
  const signedOut = world({ user: null });
  const denied = await forumRoute(request('GET', '/api/forum/me'), ENV, signedOut.fetchImpl);
  assert.equal(denied.status, 401);

  const w = world();
  const ok = await forumRoute(request('PUT', '/api/forum/me', { displayName: 'سالم الحسنى' }, 'session-token'), ENV, w.fetchImpl);
  assert.equal(ok.status, 200);
  const saved = w.calls.find((call) => call.method === 'POST' && call.path === '/rest/v1/forum_profiles');
  assert.equal(saved.body.display_name, 'سالم الحسنى');

  const bad = await forumRoute(request('PUT', '/api/forum/me', { displayName: 'x' }, 'session-token'), ENV, world().fetchImpl);
  assert.equal(bad.status, 400);
  const extra = await forumRoute(request('PUT', '/api/forum/me', { displayName: 'اسم صالح', role: 'editor' }, 'session-token'), ENV, world().fetchImpl);
  assert.equal(extra.status, 400);
});

test('a member without a profile cannot post under a name another member holds', async () => {
  const body = { section: 'dawah', title: 'عنوان الموضوع الجديد', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.', authorName: 'سالم الحسنى' };
  const held = world({ nameHeldBy: 'someone-else' });
  const refused = await forumRoute(request('POST', '/api/forum/topics', body, 'session-token'), ENV, held.fetchImpl);
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, 'name_taken');
  assert.equal(held.calls.some((call) => call.method === 'POST' && call.path === '/rest/v1/forum_topics'), false, 'nothing was written');

  const free = world();
  const accepted = await forumRoute(request('POST', '/api/forum/topics', body, 'session-token'), ENV, free.fetchImpl);
  assert.equal(accepted.status, 201);
});

test('a name another member already holds is refused with 409, not saved', async () => {
  const taken = world({ profileNameTaken: true });
  const res = await forumRoute(request('PUT', '/api/forum/me', { displayName: 'سالم الحسنى' }, 'session-token'), ENV, taken.fetchImpl);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, 'name_taken');
  assert.match(body.error, /مستخدم/);
});

function ownedTopic(authorId) {
  return [{ id: TOPIC_ID, section: 'dawah', title: 'عنوان الموضوع', body: 'نص الموضوع الذي يزيد عن عشرين حرفًا.', author_id: authorId || USER.id, status: 'published', pinned: false, locked: false, created_at: '2026-12-21T00:00:00Z', last_activity_at: '2026-12-21T00:00:00Z' }];
}

test('only the writer or a supervisor edits or deletes a topic', async () => {
  const mine = world({ topics: ownedTopic() });
  const edited = await forumRoute(request('PATCH', '/api/forum/topics/' + TOPIC_ID, { body: 'نص الموضوع بعد التعديل وهو أطول من عشرين حرفًا.' }, 'session-token'), ENV, mine.fetchImpl);
  assert.equal(edited.status, 200);
  const patchCall = mine.calls.find((call) => call.method === 'PATCH');
  assert.ok(patchCall.body.edited_at, 'the edit time is recorded');

  const other = world({ topics: ownedTopic('99999999-9999-4999-8999-999999999999') });
  const refused = await forumRoute(request('PATCH', '/api/forum/topics/' + TOPIC_ID, { body: 'محاولة تعديل موضوع غيري بنص طويل.' }, 'session-token'), ENV, other.fetchImpl);
  assert.equal(refused.status, 403);

  const supervisor = world({ topics: ownedTopic('99999999-9999-4999-8999-999999999999'), admin: true });
  const allowed = await forumRoute(request('PATCH', '/api/forum/topics/' + TOPIC_ID, { title: 'عنوان من المشرف' }, 'session-token'), ENV, supervisor.fetchImpl);
  assert.equal(allowed.status, 200);

  const removed = await forumRoute(request('DELETE', '/api/forum/topics/' + TOPIC_ID, undefined, 'session-token'), ENV, world({ topics: ownedTopic() }).fetchImpl);
  assert.equal(removed.status, 200);
});

test('pinning, locking and moving a topic is for supervisors only', async () => {
  const member = world({ topics: ownedTopic() });
  const denied = await forumRoute(request('POST', '/api/forum/topics/' + TOPIC_ID + '/moderation', { pinned: true }, 'session-token'), ENV, member.fetchImpl);
  assert.equal(denied.status, 403);

  const admin = world({ topics: ownedTopic(), admin: true });
  const ok = await forumRoute(request('POST', '/api/forum/topics/' + TOPIC_ID + '/moderation', { pinned: true, locked: true }, 'session-token'), ENV, admin.fetchImpl);
  assert.equal(ok.status, 200);
  const call = admin.calls.find((entry) => entry.method === 'PATCH');
  assert.equal(call.body.pinned, true);
  assert.equal(call.body.locked, true);

  const badSection = await forumRoute(request('POST', '/api/forum/topics/' + TOPIC_ID + '/moderation', { section: 'unknown' }, 'session-token'), ENV, world({ topics: ownedTopic(), admin: true }).fetchImpl);
  assert.equal(badSection.status, 400);
});

test('a member reports a post, and only supervisors read or resolve the reports', async () => {
  const w = world({ topics: ownedTopic() });
  const reported = await forumRoute(request('POST', '/api/forum/reports', { targetType: 'topic', targetId: TOPIC_ID, reason: 'سبّ وطعن في عرض المسلم' }, 'session-token'), ENV, w.fetchImpl);
  assert.equal(reported.status, 201);
  const insert = w.calls.find((call) => call.method === 'POST' && call.path === '/rest/v1/forum_reports');
  assert.equal(insert.body.target_type, 'topic');
  assert.equal(insert.body.topic_id, TOPIC_ID);

  const short = await forumRoute(request('POST', '/api/forum/reports', { targetType: 'topic', targetId: TOPIC_ID, reason: 'سب' }, 'session-token'), ENV, world({ topics: ownedTopic() }).fetchImpl);
  assert.equal(short.status, 400);

  const memberList = await forumRoute(request('GET', '/api/forum/reports', undefined, 'session-token'), ENV, world({ reports: [] }).fetchImpl);
  assert.equal(memberList.status, 403);

  const adminList = await forumRoute(request('GET', '/api/forum/reports', undefined, 'session-token'), ENV, world({ admin: true, reports: [{ id: TOPIC_ID, target_type: 'topic', target_id: TOPIC_ID, reason: 'سبّ', status: 'open', created_at: '2026-12-21T02:00:00Z' }] }).fetchImpl);
  assert.equal(adminList.status, 200);
  const body = await adminList.json();
  assert.equal(body.items.length, 1);

  const resolved = await forumRoute(request('PATCH', '/api/forum/reports/' + TOPIC_ID, { status: 'resolved' }, 'session-token'), ENV, world({ admin: true }).fetchImpl);
  assert.equal(resolved.status, 200);
});

const OTHER_USER = '99999999-9999-4999-8999-999999999999';

test('a reply notifies the topic writer, but never notifies you about your own reply', async () => {
  const other = world({ topics: [{ id: TOPIC_ID, section: 'dawah', status: 'published', locked: false, author_id: OTHER_USER, title: 'عنوان' }] });
  const ok = await forumRoute(request('POST', '/api/forum/topics/' + TOPIC_ID + '/replies', { body: 'رد على موضوع غيري' }, 'session-token'), ENV, other.fetchImpl);
  assert.equal(ok.status, 201);
  const note = other.calls.find((call) => call.method === 'POST' && call.path === '/rest/v1/forum_notifications');
  assert.ok(note, 'the topic writer gets a notification');
  assert.equal(note.body.user_id, OTHER_USER);
  assert.equal(note.body.kind, 'topic_reply');
  assert.equal(note.body.topic_id, TOPIC_ID);

  const mine = world({ topics: [{ id: TOPIC_ID, section: 'dawah', status: 'published', locked: false, author_id: USER.id, title: 'عنوان' }] });
  await forumRoute(request('POST', '/api/forum/topics/' + TOPIC_ID + '/replies', { body: 'رد على موضوعي' }, 'session-token'), ENV, mine.fetchImpl);
  assert.equal(mine.calls.some((call) => call.path === '/rest/v1/forum_notifications'), false);
});

test('notifications belong to the session holder and the list needs a session', async () => {
  const signedOut = world({ user: null });
  const denied = await forumRoute(request('GET', '/api/forum/notifications'), ENV, signedOut.fetchImpl);
  assert.equal(denied.status, 401);

  const w = world({ notifications: [{ id: TOPIC_ID, kind: 'topic_reply', topic_id: TOPIC_ID, actor_name: 'سالم', snippet: 'رد', created_at: '2026-12-21T02:00:00Z', seen_at: null }] });
  const list = await forumRoute(request('GET', '/api/forum/notifications', undefined, 'session-token'), ENV, w.fetchImpl);
  assert.equal(list.status, 200);
  const body = await list.json();
  assert.equal(body.items.length, 1);
  assert.equal(body.unseen, 1);
  const call = w.calls.find((entry) => entry.path === '/rest/v1/forum_notifications');
  assert.match(call.search, /user_id=eq\./);
});

test('forum search needs two letters and neutralises query syntax', async () => {
  const w = world();
  const short = await forumRoute(request('GET', '/api/forum/search?q=a'), ENV, w.fetchImpl);
  assert.equal(short.status, 400);

  const ok = await forumRoute(request('GET', '/api/forum/search?q=' + encodeURIComponent('الغدير')), ENV, w.fetchImpl);
  assert.equal(ok.status, 200);
  const call = w.calls.find((entry) => entry.path === '/rest/v1/forum_topics');
  assert.match(call.search, /status=eq\.published/);
  assert.ok(!/\*\*/.test(decodeURIComponent(call.search)), 'a typed asterisk must not become a wildcard pattern');

  const sneaky = world();
  await forumRoute(request('GET', '/api/forum/search?q=' + encodeURIComponent('a*,b')), ENV, sneaky.fetchImpl);
  const call2 = sneaky.calls.find((entry) => entry.path === '/rest/v1/forum_topics');
  assert.ok(call2, 'the query still runs after neutralising the syntax');
  assert.ok(!/or=\(.*,.*,/.test(decodeURIComponent(call2.search)), 'the comma never splits the or filter');
});

test('forum roles are listed and set by supervisors only', async () => {
  const member = world({ admin: false });
  const listed = await forumRoute(request('GET', '/api/forum/admin/profiles', undefined, 'session-token'), ENV, member.fetchImpl);
  assert.equal(listed.status, 403);
  const set = await forumRoute(request('POST', '/api/forum/admin/profiles', { email: 'member@example.com', role: 'editor' }, 'session-token'), ENV, member.fetchImpl);
  assert.equal(set.status, 403);

  const admin = world({ admin: true });
  const ok = await forumRoute(request('GET', '/api/forum/admin/profiles', undefined, 'session-token'), ENV, admin.fetchImpl);
  assert.equal(ok.status, 200);
});

test('a supervisor gives a role by email, and the role is checked before anything is written', async () => {
  const admin = world({ admin: true });
  const saved = await forumRoute(request('POST', '/api/forum/admin/profiles', { email: 'member@example.com', role: 'debater' }, 'session-token'), ENV, admin.fetchImpl);
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.role, 'debater');
  assert.equal(body.displayName, 'أبو عبد الله');
  const write = admin.calls.find((entry) => entry.method === 'POST' && entry.path === '/rest/v1/forum_profiles');
  assert.equal(write.body.role, 'debater');
  assert.equal(write.body.user_id, USER.id);

  const badRole = await forumRoute(request('POST', '/api/forum/admin/profiles', { email: 'member@example.com', role: 'admin' }, 'session-token'), ENV, admin.fetchImpl);
  assert.equal(badRole.status, 400);

  const unknown = await forumRoute(request('POST', '/api/forum/admin/profiles', { email: 'nobody@example.com', role: 'editor' }, 'session-token'), ENV, admin.fetchImpl);
  assert.equal(unknown.status, 404);
});
