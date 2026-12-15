// Admin username sign-in: the Worker signs in for the browser, and the supervisor's email never
// leaves it. The old lookup route is closed, and the owner can be named by id without an email in
// the public config.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleRequest } from './index.js';
import { resetLoginRateLimit } from './admin-login.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ADMIN = 'aaaaaaaa-1111-4111-8111-111111111111';
const MEMBER = 'cccccccc-3333-4333-8333-333333333333';
const ADMIN_EMAIL = 'supervisor@example.test';
const MEMBER_EMAIL = 'member@example.test';

function directory(rows) {
  return {
    idFromName: (name) => 'id:' + name,
    get: () => ({
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === '/lookup') {
          const username = JSON.parse(String(init.body)).username;
          return rows[username] ? new Response(JSON.stringify({ username, email: rows[username] }), { status: 200 }) : new Response('{"error":"not found"}', { status: 404 });
        }
        if (path === '/seed') return new Response('{"seeded":false}', { status: 200 });
        if (path === '/list') return new Response('{"items":[]}', { status: 200 });
        return new Response('{}', { status: 404 });
      }
    })
  };
}

function fakeSupabase() {
  const calls = [];
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
    calls.push(target.pathname);
    if (target.pathname === '/auth/v1/token') {
      const body = JSON.parse(String(init.body));
      if (body.email === ADMIN_EMAIL && body.password === 'right') return reply(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, user: { id: ADMIN, email: ADMIN_EMAIL } });
      if (body.email === MEMBER_EMAIL && body.password === 'right') return reply(200, { access_token: 'mt', refresh_token: 'mr', expires_in: 3600, user: { id: MEMBER, email: MEMBER_EMAIL } });
      return reply(400, { error: 'invalid_grant' });
    }
    if (target.pathname === '/rest/v1/admin_users') {
      const id = decodeURIComponent((target.search.match(/user_id=eq\.([^&]+)/) || [])[1] || '');
      return reply(200, id === ADMIN ? [{ user_id: ADMIN }] : []);
    }
    if (target.pathname === '/auth/v1/admin/users') return reply(200, { users: [{ id: ADMIN, email: ADMIN_EMAIL }] });
    return reply(404, {});
  }
  fetchImpl.calls = calls;
  return fetchImpl;
}

const env = (extra) => Object.assign({
  DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', PROXY_SHARED_SECRET: 's',
  ADMIN_DIRECTORY: directory({ admin: ADMIN_EMAIL, member: MEMBER_EMAIL })
}, extra || {});

async function post(path, payload, e, fetchImpl, headers) {
  const res = await handleRequest(new Request(ORIGIN + path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(payload) }), e || env(), fetchImpl || fakeSupabase());
  const text = await res.text();
  let body = text; try { body = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, body, text };
}

test('the old lookup route no longer answers with an email', async () => {
  resetLoginRateLimit();
  const res = await post('/api/admin/lookup', { username: 'admin' });
  assert.equal(res.status, 404);
  assert.doesNotMatch(res.text, /@/);
});

test('username and password return a session and never the email', async () => {
  resetLoginRateLimit();
  const res = await post('/api/admin/login', { username: 'admin', password: 'right' });
  assert.equal(res.status, 200);
  assert.equal(res.body.access_token, 'at');
  assert.equal(res.body.refresh_token, 'rt');
  assert.doesNotMatch(res.text, /supervisor@example\.test|@/);
});

test('an unknown username and a wrong password give the same answer', async () => {
  resetLoginRateLimit();
  const unknown = await post('/api/admin/login', { username: 'nobody', password: 'right' });
  const wrong = await post('/api/admin/login', { username: 'admin', password: 'wrong' });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(unknown.body, wrong.body);
  assert.doesNotMatch(unknown.text + wrong.text, /@/);
});

test('a correct password for a non-supervisor account answers exactly like a wrong password', async () => {
  resetLoginRateLimit();
  const member = await post('/api/admin/login', { username: 'member', password: 'right' });
  const wrong = await post('/api/admin/login', { username: 'admin', password: 'wrong' });
  // 401, not 403: a distinct answer here would confirm to a password sprayer that the password it
  // tried is valid for a member account.
  assert.equal(member.status, 401);
  assert.equal(member.status, wrong.status);
  assert.deepEqual(member.body, wrong.body);
  assert.equal(member.body.access_token, undefined);
  assert.doesNotMatch(member.text, /@|مشرف/);
});

test('attempts are limited per address', async () => {
  resetLoginRateLimit();
  const headers = { 'cf-connecting-ip': '203.0.113.9' };
  let last;
  for (let i = 0; i < 11; i += 1) last = await post('/api/admin/login', { username: 'admin', password: 'wrong' }, env(), fakeSupabase(), headers);
  assert.equal(last.status, 429);
  const other = await post('/api/admin/login', { username: 'admin', password: 'right' }, env(), fakeSupabase(), { 'cf-connecting-ip': '203.0.113.10' });
  assert.equal(other.status, 200);
});

test('GET on the login route is refused and a missing directory is a plain 503', async () => {
  resetLoginRateLimit();
  const get = await handleRequest(new Request(ORIGIN + '/api/admin/login'), env(), fakeSupabase());
  assert.equal(get.status, 405);
  const none = await post('/api/admin/login', { username: 'admin', password: 'right' }, env({ ADMIN_DIRECTORY: undefined }));
  assert.equal(none.status, 503);
});

test('the owner can be named by user id alone and keeps manage rights', async () => {
  const e = env({ OWNER_ADMIN_IDS: ADMIN, OWNER_ADMIN_EMAILS: undefined });
  const fetchImpl = fakeSupabase();
  const res = await handleRequest(new Request(ORIGIN + '/api/admin/supervisors', { headers: { authorization: 'Bearer admin-token' } }), e, async (url, init) => {
    const target = new URL(String(url));
    if (target.pathname === '/auth/v1/user') return { ok: true, status: 200, json: async () => ({ id: ADMIN, email: ADMIN_EMAIL }) };
    return fetchImpl(url, init);
  });
  const body = await res.json();
  assert.equal(body.canManage, true);
});

test('wrangler.jsonc no longer carries an owner email, and the deploy passes one in', () => {
  const wrangler = fs.readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
  assert.doesNotMatch(wrangler, /"OWNER_ADMIN_EMAILS"\s*:/);
  assert.doesNotMatch(wrangler, /@[a-z0-9-]+\.[a-z]{2,}/i);
  const workflow = fs.readFileSync(new URL('../../.github/workflows/cloudflare-worker.yml', import.meta.url), 'utf8');
  assert.match(workflow, /OWNER_ADMIN_IDS: \$\{\{ secrets\.OWNER_ADMIN_IDS \}\}/);
  assert.match(workflow, /Missing owner configuration/);
});

test('no page or dashboard source still calls the lookup route', () => {
  for (const file of ['../../app/admin.html', '../../dashboard/src/api.js', '../../dashboard/src/components/signin.js']) {
    assert.doesNotMatch(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), /admin\/lookup/);
  }
});

test('a Turnstile token from the form is passed on to Supabase Auth', async () => {
  resetLoginRateLimit();
  let sent = null;
  const base = fakeSupabase();
  const fetchImpl = async (url, init) => {
    if (new URL(String(url)).pathname === '/auth/v1/token') sent = JSON.parse(String(init.body));
    return base(url, init);
  };
  const res = await post('/api/admin/login', { username: 'admin', password: 'right', turnstileToken: 'ts-token' }, env(), fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(sent.gotrue_meta_security.captcha_token, 'ts-token');
});

// The shared counter: every isolate asks the same Durable Object, so the window is per address and
// not per isolate. The fake below stands in for that object and keeps the count in one place.
function sharedLimiter() {
  const counts = new Map();
  const seen = [];
  return {
    seen,
    namespace: {
      idFromName: (name) => 'id:' + name,
      get: () => ({
        fetch: async (url, init) => {
          if (new URL(String(url)).pathname !== '/consume') return new Response('{}', { status: 404 });
          const body = JSON.parse(String(init && init.body));
          seen.push(body.address);
          const now = Date.now();
          const entry = counts.get(body.address) || { count: 0, resetAt: now + 600000 };
          if (entry.resetAt <= now) { entry.count = 0; entry.resetAt = now + 600000; }
          entry.count += 1;
          counts.set(body.address, entry);
          return new Response(JSON.stringify({ allowed: entry.count <= 10, count: entry.count, retry_after_ms: entry.resetAt - now }), {
            status: 200, headers: { 'Content-Type': 'application/json' }
          });
        }
      })
    }
  };
}

test('the shared counter holds the limit even when the isolate memory is empty', async () => {
  const shared = sharedLimiter();
  const e = env({ ADMIN_LOGIN_LIMITER: shared.namespace });
  const headers = { 'cf-connecting-ip': '198.51.100.7' };
  let last;
  for (let i = 0; i < 11; i += 1) {
    // Clearing the module map each round stands in for a request that landed on a fresh isolate.
    resetLoginRateLimit();
    last = await post('/api/admin/login', { username: 'admin', password: 'wrong' }, e, fakeSupabase(), headers);
  }
  assert.equal(last.status, 429);
  assert.equal(shared.seen.length, 11);
  const other = await post('/api/admin/login', { username: 'admin', password: 'right' }, e, fakeSupabase(), { 'cf-connecting-ip': '198.51.100.8' });
  assert.equal(other.status, 200);
});

test('a counter that cannot answer fails closed instead of letting the attempt through', async () => {
  resetLoginRateLimit();
  const broken = { idFromName: (name) => 'id:' + name, get: () => ({ fetch: async () => new Response('{}', { status: 500 }) }) };
  const res = await post('/api/admin/login', { username: 'admin', password: 'right' }, env({ ADMIN_LOGIN_LIMITER: broken }), fakeSupabase(), { 'cf-connecting-ip': '198.51.100.9' });
  assert.equal(res.status, 503);
  assert.equal(res.body.access_token, undefined);
});
