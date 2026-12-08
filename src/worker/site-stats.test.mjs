// Private visitor statistics: the public beacon never fails a visitor and never leaks a number,
// and the summary is readable only through the admin gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { cairoDay, dayOffset } from './site-stats.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ADMIN = 'aaaaaaaa-1111-4111-8111-111111111111';
const OUTSIDER = 'cccccccc-3333-4333-8333-333333333333';
const TOKENS = {
  'admin-token': { id: ADMIN, email: 'admin@example.test' },
  'user-token': { id: OUTSIDER, email: 'user@example.test' }
};

function fakeStats(handler) {
  const hits = [];
  const summaries = [];
  const cache = new Map();
  return {
    hits,
    summaries,
    cache,
    namespace: {
      idFromName: (name) => 'id:' + name,
      get: (id) => ({
        fetch: async (url, init) => {
          const target = new URL(String(url));
          if (target.pathname === '/hit') {
            hits.push({ id, body: JSON.parse(String(init && init.body)) });
            return new Response(null, { status: 204 });
          }
          if (target.pathname === '/cache') {
            const key = target.searchParams.get('key');
            if ((init && init.method) === 'POST') {
              const body = JSON.parse(String(init.body));
              cache.set(key, { value: body.value, updatedAt: body.updatedAt });
              return new Response(null, { status: 204 });
            }
            const row = cache.get(key);
            if (!row) return new Response(JSON.stringify({ error: 'miss' }), { status: 404 });
            return new Response(JSON.stringify(row), { status: 200 });
          }
          summaries.push(target.search);
          return new Response(JSON.stringify(handler ? handler() : { today: 4, yesterday: 2, week: 9, total: 30, topPages: [{ name: '/v3/', hits: 6 }], topItems: [{ name: 'majlis-007', hits: 3 }] }), {
            status: 200, headers: { 'Content-Type': 'application/json' }
          });
        }
      })
    }
  };
}

function fakeSupabase(admins, accounts) {
  const accountCalls = [];
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (target.pathname === '/auth/v1/admin/users') {
      const all = accounts || [];
      const page = Number(target.searchParams.get('page') || 1);
      const perPage = Number(target.searchParams.get('per_page') || 50);
      accountCalls.push({ page, perPage });
      return reply(200, { users: all.slice((page - 1) * perPage, page * perPage) });
    }
    if (target.pathname === '/rest/v1/admin_users') return reply(200, admins.map((row) => ({ ...row })));
    return reply(404, {});
  }
  fetchImpl.accountCalls = accountCalls;
  return fetchImpl;
}

async function call(path, options, env) {
  const request = new Request(ORIGIN + path, {
    method: options.method || 'GET',
    headers: options.headers || {},
    body: options.body
  });
  const res = await handleRequest(request, env, options.fetchImpl);
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* empty body stays text */ }
  return { status: res.status, headers: res.headers, body };
}

const productionEnv = (stats) => ({
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  PROXY_SHARED_SECRET: 's',
  SITE_STATS: stats && stats.namespace
});

test('cairoDay reads the Cairo calendar day, not UTC', () => {
  // 22:30 UTC on 3 December is already 4 December in Cairo (UTC+2).
  assert.equal(cairoDay(new Date('2026-12-03T22:30:00Z')), '2026-12-04');
  assert.equal(cairoDay(new Date('2026-12-03T10:00:00Z')), '2026-12-03');
});

test('dayOffset walks calendar days across month and year edges', () => {
  assert.equal(dayOffset('2026-12-01', -1), '2026-11-30');
  assert.equal(dayOffset('2027-01-01', -1), '2026-12-31');
  assert.equal(dayOffset('2026-12-03', -6), '2026-11-27');
});

test('the beacon counts a page view and answers 204 with no cookie', async () => {
  const stats = fakeStats();
  const res = await call('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'page', name: '/v3/' }),
    fetchImpl: fakeSupabase([])
  }, productionEnv(stats));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(stats.hits.length, 1);
  assert.equal(stats.hits[0].id, 'id:site');
  assert.equal(stats.hits[0].body.kind, 'page');
  assert.equal(stats.hits[0].body.name, '/v3/');
  assert.match(stats.hits[0].body.day, /^\d{4}-\d{2}-\d{2}$/);
});

test('an item open is counted separately from a page view', async () => {
  const stats = fakeStats();
  await call('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'item', name: 'majlis-007' }),
    fetchImpl: fakeSupabase([])
  }, productionEnv(stats));
  assert.equal(stats.hits[0].body.kind, 'item');
  assert.equal(stats.hits[0].body.name, 'majlis-007');
});

test('a broken or empty beacon is ignored without an error', async () => {
  const stats = fakeStats();
  const bad = await call('/api/track', { method: 'POST', body: 'not json', fetchImpl: fakeSupabase([]) }, productionEnv(stats));
  const empty = await call('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'page', name: '' }), fetchImpl: fakeSupabase([]) }, productionEnv(stats));
  const get = await call('/api/track', { method: 'GET', fetchImpl: fakeSupabase([]) }, productionEnv(stats));
  assert.equal(bad.status, 204);
  assert.equal(empty.status, 204);
  assert.equal(get.status, 204);
  assert.equal(stats.hits.length, 0);
});

test('the counter never fails the visitor when the binding is missing', async () => {
  const res = await call('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'page', name: '/v3/' }),
    fetchImpl: fakeSupabase([])
  }, productionEnv(null));
  assert.equal(res.status, 204);
});

test('the stats summary is closed to a signed-in visitor who is not a supervisor', async () => {
  const stats = fakeStats();
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer user-token' }, fetchImpl: fakeSupabase([]) }, productionEnv(stats));
  assert.equal(res.status, 403);
  assert.equal(stats.summaries.length, 0);
});

test('the stats summary is closed to an anonymous request', async () => {
  const stats = fakeStats();
  const res = await call('/api/admin/stats', { fetchImpl: fakeSupabase([]) }, productionEnv(stats));
  assert.equal(res.status, 403);
  assert.equal(stats.summaries.length, 0);
});

test('a supervisor gets today, yesterday, the last seven days and the total', async () => {
  const stats = fakeStats();
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fakeSupabase([{ user_id: ADMIN }]) }, productionEnv(stats));
  assert.equal(res.status, 200);
  assert.equal(res.body.today, 4);
  assert.equal(res.body.yesterday, 2);
  assert.equal(res.body.week, 9);
  assert.equal(res.body.total, 30);
  assert.deepEqual(res.body.topPages, [{ name: '/v3/', hits: 6 }]);
  assert.deepEqual(res.body.topItems, [{ name: 'majlis-007', hits: 3 }]);
  const query = new URLSearchParams(stats.summaries[0].replace(/^\?/, ''));
  const today = query.get('today');
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(query.get('yesterday'), dayOffset(today, -1));
  assert.equal(query.get('weekAgo'), dayOffset(today, -6));
});

test('an unconfigured deployment reports zeroes instead of failing the panel', async () => {
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fakeSupabase([{ user_id: ADMIN }]) }, productionEnv(null));
  assert.equal(res.status, 200);
  assert.equal(res.body.ready, false);
  assert.equal(res.body.today, 0);
  assert.equal(res.body.total, 0);
});

function accountsFixture() {
  const today = cairoDay(new Date());
  const yesterday = dayOffset(today, -1);
  const old = dayOffset(today, -40);
  return [
    { id: 'u1', email: 'khaled@example.test', created_at: today + 'T09:00:00Z' },
    { id: 'u2', email: 'student@example.test', created_at: today + 'T07:00:00Z' },
    { id: 'u3', email: 'third@example.test', created_at: yesterday + 'T20:00:00Z' },
    { id: 'u4', email: 'early@example.test', created_at: old + 'T10:00:00Z' }
  ];
}

test('the panel counts real accounts, today and the last seven days', async () => {
  const stats = fakeStats();
  const fake = fakeSupabase([{ user_id: ADMIN }], accountsFixture());
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fake }, productionEnv(stats));
  assert.equal(res.status, 200);
  assert.equal(res.body.accounts.total, 4);
  assert.equal(res.body.accounts.today, 2);
  assert.equal(res.body.accounts.week, 3);
  assert.equal(res.body.accounts.truncated, false);
  assert.match(res.body.accounts.fetchedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('the newest accounts come back with email and date, newest first', async () => {
  const stats = fakeStats();
  const fake = fakeSupabase([{ user_id: ADMIN }], accountsFixture());
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fake }, productionEnv(stats));
  const newest = res.body.accounts.newest;
  assert.equal(newest.length, 4);
  assert.equal(newest[0].email, 'khaled@example.test');
  assert.equal(newest[1].email, 'student@example.test');
  assert.equal(newest[3].email, 'early@example.test');
  assert.match(newest[0].day, /^\d{4}-\d{2}-\d{2}$/);
});

test('a short page is the whole list, so counting stops at one request', async () => {
  const stats = fakeStats();
  const fake = fakeSupabase([{ user_id: ADMIN }], accountsFixture());
  await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fake }, productionEnv(stats));
  assert.equal(fake.accountCalls.length, 1);
  assert.equal(fake.accountCalls[0].perPage, 1000);
});

test('the count is cached, so reopening the panel does not page the auth service', async () => {
  const stats = fakeStats();
  const fake = fakeSupabase([{ user_id: ADMIN }], accountsFixture());
  const first = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fake }, productionEnv(stats));
  const second = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fake }, productionEnv(stats));
  assert.equal(fake.accountCalls.length, 1);
  assert.deepEqual(second.body.accounts, first.body.accounts);
  assert.equal(stats.cache.has('accounts'), true);
});

test('an auth failure keeps the last good count instead of blanking the panel', async () => {
  const stats = fakeStats();
  const fake = fakeSupabase([{ user_id: ADMIN }], accountsFixture());
  await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: fake }, productionEnv(stats));
  // Expire the cache, then make the auth service fail.
  const cached = stats.cache.get('accounts');
  stats.cache.set('accounts', { value: cached.value, updatedAt: Date.now() - 11 * 60 * 1000 });
  const broken = async (url, init) => {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    if (target.pathname === '/auth/v1/user') return { ok: true, status: 200, json: async () => TOKENS['admin-token'] };
    if (target.pathname === '/rest/v1/admin_users') return { ok: true, status: 200, json: async () => [{ user_id: ADMIN }] };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer admin-token' }, fetchImpl: broken }, productionEnv(stats));
  assert.equal(res.status, 200);
  assert.equal(res.body.accounts.total, 4);
});

test('accounts are never served to a visitor who is not a supervisor', async () => {
  const stats = fakeStats();
  const fake = fakeSupabase([], accountsFixture());
  const res = await call('/api/admin/stats', { headers: { Authorization: 'Bearer user-token' }, fetchImpl: fake }, productionEnv(stats));
  assert.equal(res.status, 403);
  assert.equal(fake.accountCalls.length, 0);
  assert.equal(JSON.stringify(res.body).includes('@example.test'), false);
});

test('the public beacon returns no account data at all', async () => {
  const stats = fakeStats();
  const res = await call('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'page', name: '/v3/' }),
    fetchImpl: fakeSupabase([], accountsFixture())
  }, productionEnv(stats));
  assert.equal(res.status, 204);
  assert.equal(res.body, '');
});

test('the beacon only counts known pages and plain item ids', async () => {
  const stats = fakeStats();
  const send = (kind, name) => call('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, name }), fetchImpl: fakeSupabase([]) }, productionEnv(stats));
  await send('page', '/wp-login.php');
  await send('page', '/v3/?x=' + 'a'.repeat(40));
  await send('page', '/v3/about.html');
  await send('item', 'مجلس صحيح البخاري رقم 52');
  await send('item', '<script>alert(1)</script>');
  await send('item', 'bukhari-12');
  const counted = stats.hits.map((h) => h.body.kind + ':' + h.body.name);
  assert.deepEqual(counted, ['page:/v3/about.html', 'item:bukhari-12']);
});

test('public v3 pages are tracked except the private account deletion flow', async () => {
  const { TRACKED_PAGES } = await import('./site-stats.js');
  const fs = await import('node:fs');
  const files = fs.readdirSync(new URL('../../app/v3/', import.meta.url)).filter((f) => f.endsWith('.html'));
  assert.ok(files.length > 0);
  assert.ok(files.includes('delete-account.html'));
  assert.equal(TRACKED_PAGES.has('/v3/delete-account.html'), false);
  for (const f of files.filter(name => name !== 'delete-account.html')) {
    assert.ok(TRACKED_PAGES.has('/v3/' + f), f);
  }
});

test('the daily cap stops new names but keeps counting names already seen', async () => {
  const { SiteStats, NEW_NAMES_PER_DAY } = await import('./site-stats.js');
  const rows = new Map();
  const sql = {
    exec(query, ...args) {
      const q = query.replace(/\s+/g, ' ');
      const out = (list) => ({ toArray: () => list, one: () => list[0] });
      if (/^CREATE TABLE/i.test(q)) return out([]);
      if (/SELECT 1 AS seen/.test(q)) return out(rows.has(args.join('|')) ? [{ seen: 1 }] : []);
      if (/SELECT count\(\*\)/.test(q)) return out([{ n: [...rows.keys()].filter((k) => k.startsWith(args[0] + '|' + args[1] + '|')).length }]);
      if (/^INSERT INTO views/.test(q)) { const k = args.slice(0, 3).join('|'); rows.set(k, (rows.get(k) || 0) + 1); return out([]); }
      return out([]);
    }
  };
  const object = new SiteStats({ storage: { sql } }, {});
  const hit = (name) => object.fetch(new Request('https://site-stats/hit', { method: 'POST', body: JSON.stringify({ day: '2026-12-04', kind: 'item', name }) }));
  for (let i = 0; i < NEW_NAMES_PER_DAY.item; i += 1) await hit('id-' + i);
  await hit('brand-new');
  await hit('id-0');
  assert.equal(rows.has('2026-12-04|item|brand-new'), false);
  assert.equal(rows.get('2026-12-04|item|id-0'), 2);
});
