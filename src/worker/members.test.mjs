// Subscription state is the only thing that opens the members section, so these tests pin
// where it comes from (the member_subscriptions row, read with the service role), who may
// change it (a verified supervisor only), and what a non-subscriber receives (a preview,
// never content).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { supabaseAccess } from './admin-api.js';
import {
  memberApiRoute,
  membersAdminRoute,
  subscriptionActive,
  subscriptionView,
  earlyAccessView,
  MEMBER_WELCOME,
  MEMBER_ERRORS
} from './members.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ENV = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_PUBLISHABLE_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key'
};
const TOKENS = {
  'member-token': { id: 'user-1', email: 'member@example.test' },
  'admin-token': { id: 'admin-1', email: 'admin@example.test' }
};
const LESSONS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'شرح صحيح مسلم ١',
    category: 'صوتيات',
    sheikh: 'خالد الحارس',
    starts_at: '2026-11-20T18:00:00.000Z',
    recording_url: 'https://example.test/majlis-001.mp3',
    stream_url: null,
    duration_seconds: 3600,
    content_type: 'audio'
  }
];
const ARCHIVE = [{ id: 12, title: 'مجلس صحيح مسلم ٦٩', duration: '1:12:00', by: '', url: 'https://t.me/horaseosona/12' }];

function futureIso(days) { return new Date(Date.now() + days * 86400000).toISOString(); }
function pastIso(days) { return new Date(Date.now() - days * 86400000).toISOString(); }

function activeRow(overrides) {
  return {
    user_id: 'user-1',
    status: 'active',
    plan: 'monthly',
    started_at: pastIso(3),
    current_period_end: futureIso(27),
    source: 'manual',
    welcome_seen_at: null,
    ...(overrides || {})
  };
}

function makeFake(options) {
  const opts = options || {};
  const calls = [];
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    calls.push({
      method: (init && init.method) || 'GET',
      path: target.pathname + target.search,
      auth: headers.get('authorization'),
      prefer: headers.get('prefer'),
      body: init && init.body ? String(init.body) : null
    });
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
    if (target.pathname === '/auth/v1/admin/users') {
      return reply(200, { users: opts.users || [
        { id: 'user-1', email: 'member@example.test' },
        { id: 'user-2', email: 'other@example.test' }
      ] });
    }
    if (target.pathname === '/rest/v1/admin_users') {
      return reply(200, target.search.includes('admin-1') ? [{ user_id: 'admin-1' }] : []);
    }
    if (target.pathname === '/rest/v1/lectures') return reply(200, LESSONS);
    if (target.pathname === '/rest/v1/member_early_access') {
      const method = (init && init.method) || 'GET';
      if (method === 'POST') return reply(201, [{ id: 'ea-new', ...JSON.parse(init.body) }]);
      if (method === 'DELETE') return reply(200, [{ id: 'ea-1', title: 'مادة' }]);
      return reply(200, opts.early || []);
    }
    if (target.pathname === '/rest/v1/member_subscriptions') {
      const method = (init && init.method) || 'GET';
      if (method === 'POST') return reply(201, [{ ...JSON.parse(init.body) }]);
      if (method === 'PATCH') {
        const patch = JSON.parse(init.body);
        return reply(200, [{ user_id: 'user-1', welcome_seen_at: patch.welcome_seen_at }]);
      }
      return reply(200, opts.subscription ? [opts.subscription] : []);
    }
    return reply(404, {});
  }
  return { fetchImpl, calls };
}

function memberRequest(path, options) {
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

function helpers() {
  return { archive: async () => ARCHIVE };
}

/* ---------- the rule itself ---------- */

test('only an active row inside its paid period opens the section', () => {
  assert.equal(subscriptionActive(activeRow()), true);
  assert.equal(subscriptionActive(activeRow({ current_period_end: pastIso(1) })), false);
  assert.equal(subscriptionActive(activeRow({ status: 'canceled' })), false);
  assert.equal(subscriptionActive(activeRow({ status: 'pending' })), false);
  assert.equal(subscriptionActive(activeRow({ status: 'expired' })), false);
  assert.equal(subscriptionActive(null), false);
  // No end date means an open-ended manual activation, not an expired one.
  assert.equal(subscriptionActive(activeRow({ current_period_end: null })), true);
});

test('the period end is evaluated at the moment of the check', () => {
  const row = activeRow({ current_period_end: '2026-12-10T00:00:00.000Z' });
  assert.equal(subscriptionActive(row, Date.parse('2026-12-09T23:59:59.000Z')), true);
  assert.equal(subscriptionActive(row, Date.parse('2026-12-10T00:00:01.000Z')), false);
});

test('an expired period reads as inactive without anyone switching it off', () => {
  const view = subscriptionView(activeRow({ current_period_end: pastIso(1) }));
  assert.equal(view.status, 'active');
  assert.equal(view.active, false);
  assert.equal(view.welcome_pending, false);
});

test('an early-access item is early until its public release passes', () => {
  const now = Date.parse('2026-12-05T00:00:00.000Z');
  assert.equal(earlyAccessView({ available_at: '2026-12-09T00:00:00.000Z' }, now).early, true);
  assert.equal(earlyAccessView({ available_at: '2026-12-01T00:00:00.000Z' }, now).early, false);
  assert.equal(earlyAccessView({ available_at: null }, now).early, true);
});

/* ---------- what a member gets ---------- */

test('signed-out callers are told to sign in, not shown content', async () => {
  const fake = makeFake();
  const me = await memberApiRoute(memberRequest('/api/member/me'), ENV, fake.fetchImpl, helpers());
  assert.equal(me.status, 401);
  assert.equal((await me.json()).code, 'signed_out');
  const library = await memberApiRoute(memberRequest('/api/member/library'), ENV, fake.fetchImpl, helpers());
  assert.equal(library.status, 401);
});

test('an active subscriber gets the badge state, the welcome and the early-access lane', async () => {
  const fake = makeFake({
    subscription: activeRow(),
    early: [{ id: 'ea-1', title: 'درس جديد', url: 'https://example.test/new', kind: 'lecture', available_at: futureIso(4) }]
  });
  const response = await memberApiRoute(memberRequest('/api/member/me', { token: 'member-token' }), ENV, fake.fetchImpl, helpers());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.subscription.active, true);
  assert.equal(body.subscription.welcome_pending, true);
  assert.equal(body.welcome.body, MEMBER_WELCOME.body);
  assert.equal(body.early_access.length, 1);
  assert.equal(body.early_access[0].early, true);
  // The row is read with the service role, and the member's own token never reaches it.
  const read = fake.calls.find((call) => call.path.startsWith('/rest/v1/member_subscriptions'));
  assert.equal(read.auth, 'Bearer service-key');
});

test('a lapsed subscription is inactive and hides the welcome and early access', async () => {
  const fake = makeFake({ subscription: activeRow({ current_period_end: pastIso(2) }) });
  const response = await memberApiRoute(memberRequest('/api/member/me', { token: 'member-token' }), ENV, fake.fetchImpl, helpers());
  const body = await response.json();
  assert.equal(body.subscription.active, false);
  assert.equal(body.welcome, null);
  assert.deepEqual(body.early_access, []);
});

test('the members library is closed to a non-subscriber and says why', async () => {
  const fake = makeFake({ subscription: { user_id: 'user-1', status: 'canceled', current_period_end: pastIso(5) } });
  const response = await memberApiRoute(memberRequest('/api/member/library', { token: 'member-token' }), ENV, fake.fetchImpl, helpers());
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.code, 'subscription_required');
  assert.equal(body.error, MEMBER_ERRORS.subscriptionRequired);
  assert.equal(body.subscription.active, false);
  assert.equal(JSON.stringify(body).includes('majlis-001.mp3'), false);
});

test('the members library serves lessons, the archive and early access to a subscriber', async () => {
  const fake = makeFake({
    subscription: activeRow(),
    early: [{ id: 'ea-1', title: 'درس جديد', url: 'https://example.test/new', kind: 'lecture', available_at: futureIso(3) }]
  });
  const response = await memberApiRoute(memberRequest('/api/member/library', { token: 'member-token' }), ENV, fake.fetchImpl, helpers());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.lessons.length, 1);
  assert.equal(body.lessons[0].recording_url, 'https://example.test/majlis-001.mp3');
  assert.equal(body.archive.length, 1);
  assert.equal(body.archive[0].url, 'https://t.me/horaseosona/12');
  assert.equal(body.early_access[0].early, true);
});

test('the preview shows what exists, without a single playable link', async () => {
  const fake = makeFake({ early: [{ id: 'ea-1', title: 'درس جديد', kind: 'lecture', available_at: futureIso(3) }] });
  const response = await memberApiRoute(memberRequest('/api/members/preview'), ENV, fake.fetchImpl, helpers());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.counts.lessons, 1);
  assert.equal(body.counts.archive, 1);
  assert.equal(body.counts.early_access, 1);
  assert.equal(body.lessons[0].title, 'شرح صحيح مسلم ١');
  assert.equal(body.subscribe.telegram, 'https://t.me/kha171976');
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('majlis-001.mp3'), false);
  assert.equal(serialized.includes('t.me/horaseosona'), false);
  assert.equal(serialized.includes('recording_url'), false);
});

test('marking the welcome read writes only that column on the caller row', async () => {
  const fake = makeFake({ subscription: activeRow() });
  const response = await memberApiRoute(
    memberRequest('/api/member/welcome-seen', { method: 'POST', token: 'member-token', body: {} }),
    ENV, fake.fetchImpl, helpers()
  );
  assert.equal(response.status, 200);
  const patch = fake.calls.find((call) => call.method === 'PATCH');
  assert.ok(patch, 'the welcome flag is written');
  assert.match(patch.path, /user_id=eq\.user-1/);
  assert.deepEqual(Object.keys(JSON.parse(patch.body)), ['welcome_seen_at']);
});

test('a lapsed member cannot mark the welcome read', async () => {
  const fake = makeFake({ subscription: activeRow({ current_period_end: pastIso(1) }) });
  const response = await memberApiRoute(
    memberRequest('/api/member/welcome-seen', { method: 'POST', token: 'member-token', body: {} }),
    ENV, fake.fetchImpl, helpers()
  );
  assert.equal(response.status, 403);
  assert.equal(fake.calls.some((call) => call.method === 'PATCH'), false);
});

test('there is no member route that changes subscription state', async () => {
  const fake = makeFake({ subscription: activeRow() });
  for (const path of ['/api/member/subscription', '/api/member/status', '/api/admin/members/subscription']) {
    const response = await memberApiRoute(memberRequest(path, { method: 'POST', token: 'member-token', body: { status: 'active' } }), ENV, fake.fetchImpl, helpers());
    assert.equal(response, null, path + ' must not be a member route');
  }
  const wrongMethod = await memberApiRoute(memberRequest('/api/member/me', { method: 'POST', token: 'member-token', body: {} }), ENV, fake.fetchImpl, helpers());
  assert.equal(wrongMethod.status, 405);
  assert.equal(fake.calls.some((call) => call.method === 'POST' || call.method === 'PATCH'), false);
});

test('the member routes are mounted on the Worker, not left to the 404', async () => {
  const fake = makeFake();
  const preview = await handleRequest(new Request(ORIGIN + '/api/members/preview'), ENV, fake.fetchImpl);
  assert.equal(preview.status, 200);
  const me = await handleRequest(new Request(ORIGIN + '/api/member/me'), ENV, fake.fetchImpl);
  assert.equal(me.status, 401);
});

/* ---------- what a supervisor can do ---------- */

function adminRequest(path, options) {
  return memberRequest(path, { ...(options || {}), token: 'admin-token' });
}

async function accessFor(fake) {
  return supabaseAccess(ENV, fake.fetchImpl);
}

test('the member list is closed to a non-supervisor', async () => {
  const fake = makeFake();
  const response = await membersAdminRoute(
    memberRequest('/api/admin/members', { token: 'member-token' }),
    await accessFor(fake), '/api/admin/members', ENV
  );
  assert.equal(response.status, 403);
});

test('a supervisor sees every member with their subscription state', async () => {
  const fake = makeFake({ subscription: activeRow() });
  const response = await membersAdminRoute(adminRequest('/api/admin/members'), await accessFor(fake), '/api/admin/members', ENV);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ready, true);
  assert.equal(body.active, 1);
  const member = body.items.find((item) => item.email === 'member@example.test');
  assert.equal(member.active, true);
  assert.equal(member.status, 'active');
  const other = body.items.find((item) => item.email === 'other@example.test');
  assert.equal(other.active, false);
  assert.equal(other.status, 'none');
});

test('a supervisor activates a subscription, and the row records who did it', async () => {
  const fake = makeFake();
  const response = await membersAdminRoute(
    adminRequest('/api/admin/members/subscription', { method: 'POST', body: { email: 'other@example.test', action: 'activate', days: 30 } }),
    await accessFor(fake), '/api/admin/members/subscription', ENV
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.item.active, true);
  const write = fake.calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/member_subscriptions'));
  assert.ok(write, 'the status is written with the service role');
  const payload = JSON.parse(write.body);
  assert.equal(payload.user_id, 'user-2');
  assert.equal(payload.status, 'active');
  assert.equal(payload.source, 'manual');
  assert.equal(payload.granted_by, 'admin-1');
  assert.match(write.prefer, /merge-duplicates/);
  const days = (Date.parse(payload.current_period_end) - Date.now()) / 86400000;
  assert.ok(days > 29 && days < 31, 'the paid period is thirty days out');
});

test('a supervisor turns a subscription off', async () => {
  const fake = makeFake({ subscription: activeRow() });
  const response = await membersAdminRoute(
    adminRequest('/api/admin/members/subscription', { method: 'POST', body: { email: 'member@example.test', action: 'deactivate' } }),
    await accessFor(fake), '/api/admin/members/subscription', ENV
  );
  assert.equal(response.status, 200);
  const write = fake.calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/member_subscriptions'));
  const payload = JSON.parse(write.body);
  assert.equal(payload.status, 'canceled');
  assert.equal(payload.user_id, 'user-1');
});

test('activation needs an account that exists, and a known action', async () => {
  const fake = makeFake();
  const access = await accessFor(fake);
  const missing = await membersAdminRoute(
    adminRequest('/api/admin/members/subscription', { method: 'POST', body: { email: 'nobody@example.test', action: 'activate' } }),
    access, '/api/admin/members/subscription', ENV
  );
  assert.equal(missing.status, 404);
  const badAction = await membersAdminRoute(
    adminRequest('/api/admin/members/subscription', { method: 'POST', body: { email: 'member@example.test', action: 'grant_forever' } }),
    access, '/api/admin/members/subscription', ENV
  );
  assert.equal(badAction.status, 400);
  assert.equal(fake.calls.some((call) => call.method === 'POST'), false);
});

test('early-access items are validated and only supervisors may add them', async () => {
  const fake = makeFake();
  const access = await accessFor(fake);
  const refused = await membersAdminRoute(
    memberRequest('/api/admin/early-access', { method: 'POST', token: 'member-token', body: { title: 'درس' } }),
    access, '/api/admin/early-access', ENV
  );
  assert.equal(refused.status, 403);
  const badUrl = await membersAdminRoute(
    adminRequest('/api/admin/early-access', { method: 'POST', body: { title: 'درس', url: 'http://example.test/x' } }),
    access, '/api/admin/early-access', ENV
  );
  assert.equal(badUrl.status, 400);
  const created = await membersAdminRoute(
    adminRequest('/api/admin/early-access', { method: 'POST', body: { title: 'درس جديد', url: 'https://example.test/x', kind: 'audio' } }),
    access, '/api/admin/early-access', ENV
  );
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.item.title, 'درس جديد');
  assert.equal(body.item.created_by, 'admin-1');
});
