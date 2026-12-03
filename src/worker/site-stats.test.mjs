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
  return {
    hits,
    summaries,
    namespace: {
      idFromName: (name) => 'id:' + name,
      get: (id) => ({
        fetch: async (url, init) => {
          const target = new URL(String(url));
          if (target.pathname === '/hit') {
            hits.push({ id, body: JSON.parse(String(init && init.body)) });
            return new Response(null, { status: 204 });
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

function fakeSupabase(admins) {
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (target.pathname === '/rest/v1/admin_users') return reply(200, admins.map((row) => ({ ...row })));
    return reply(404, {});
  }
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
