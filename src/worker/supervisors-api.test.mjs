// Supervisor management: list, add by email, remove. Every route sits behind the same admin
// gate as the rest of /api/admin, and the table write goes through the service role only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ADMIN = 'aaaaaaaa-1111-4111-8111-111111111111';
const SECOND = 'bbbbbbbb-2222-4222-8222-222222222222';
const OUTSIDER = 'cccccccc-3333-4333-8333-333333333333';
const TOKENS = {
  'admin-token': { id: ADMIN, email: 'admin@example.test' },
  'second-token': { id: SECOND, email: 'second@example.test' },
  'user-token': { id: OUTSIDER, email: 'user@example.test' }
};

function makeFake(state) {
  const calls = [];
  const admins = state.admins;
  const users = state.users;
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    const method = (init && init.method) || 'GET';
    calls.push({ method, path: target.pathname + target.search, auth: headers.get('authorization'), body: init && init.body ? String(init.body) : null });
    const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload, arrayBuffer: async () => Buffer.from(JSON.stringify(payload)) });
    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (target.pathname === '/auth/v1/admin/users') return reply(200, { users });
    if (target.pathname === '/rest/v1/admin_users') {
      if (method === 'POST') {
        const body = JSON.parse(init.body);
        admins.push({ user_id: body.user_id, created_at: '2026-12-03T00:00:00Z' });
        return reply(201, [{ user_id: body.user_id, created_at: '2026-12-03T00:00:00Z' }]);
      }
      if (method === 'DELETE') {
        const id = decodeURIComponent((target.search.match(/user_id=eq\.([^&]+)/) || [])[1] || '');
        const at = admins.findIndex((row) => row.user_id === id);
        if (at >= 0) admins.splice(at, 1);
        return { ok: true, status: 204, json: async () => null };
      }
      const single = (target.search.match(/user_id=eq\.([^&]+)/) || [])[1];
      if (single) return reply(200, admins.filter((row) => row.user_id === decodeURIComponent(single)).map((row) => ({ ...row })));
      return reply(200, admins.map((row) => ({ ...row })));
    }
    return reply(404, {});
  }
  return { calls, fetchImpl };
}

async function call(req, fake, envOverride) {
  const env = Object.assign({ DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key', PROXY_SHARED_SECRET: 's', OWNER_ADMIN_EMAILS: 'admin@example.test' }, envOverride || {});
  const request = new Request(ORIGIN + req.path, { method: req.method || 'GET', headers: req.headers || {}, body: req.body });
  const res = await handleRequest(request, env, fake.fetchImpl);
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, body };
}

const admin = { authorization: 'Bearer admin-token', 'content-type': 'application/json' };
const plainUser = { authorization: 'Bearer user-token', 'content-type': 'application/json' };

function baseState() {
  return {
    admins: [{ user_id: ADMIN, created_at: '2026-12-01T00:00:00Z' }, { user_id: SECOND, created_at: '2026-12-02T00:00:00Z' }],
    users: [
      { id: ADMIN, email: 'Admin@Example.test' },
      { id: SECOND, email: 'second@example.test' },
      { id: OUTSIDER, email: 'user@example.test' }
    ]
  };
}

test('a non-admin cannot read or change the supervisor list', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const list = await call({ path: '/api/admin/supervisors', headers: plainUser }, fake);
  assert.equal(list.status, 403);
  const add = await call({ method: 'POST', path: '/api/admin/supervisors', headers: plainUser, body: JSON.stringify({ email: 'user@example.test' }) }, fake);
  assert.equal(add.status, 403);
  const remove = await call({ method: 'DELETE', path: '/api/admin/supervisors/' + SECOND, headers: plainUser }, fake);
  assert.equal(remove.status, 403);
  assert.equal(state.admins.length, 2);
});

test('the list carries each supervisor email and marks the caller', async () => {
  const fake = makeFake(baseState());
  const res = await call({ path: '/api/admin/supervisors', headers: admin }, fake);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items.map((item) => item.email), ['admin@example.test', 'second@example.test']);
  assert.equal(res.body.me, ADMIN);
  assert.equal(res.body.items[0].created_at, '2026-12-01T00:00:00Z');
});

test('adding by email is case-insensitive and writes the user id once', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const res = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: ' User@Example.Test ' }) }, fake);
  assert.equal(res.status, 201);
  assert.equal(res.body.item.id, OUTSIDER);
  assert.equal(state.admins.filter((row) => row.user_id === OUTSIDER).length, 1);
  const write = fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/rest/v1/admin_users'));
  assert.equal(write.length, 1);
  assert.equal(write[0].body, JSON.stringify({ user_id: OUTSIDER }));
});

test('an unknown email is refused, and a second add is a conflict', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const missing = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: 'nobody@example.test' }) }, fake);
  assert.equal(missing.status, 404);
  const duplicate = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: 'second@example.test' }) }, fake);
  assert.equal(duplicate.status, 409);
  const invalid = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: 'not-an-email' }) }, fake);
  assert.equal(invalid.status, 400);
});

test('removing a supervisor works, and the last one cannot be removed', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const removed = await call({ method: 'DELETE', path: '/api/admin/supervisors/' + SECOND, headers: admin }, fake);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.remaining, 1);
  assert.equal(state.admins.length, 1);
  const last = await call({ method: 'DELETE', path: '/api/admin/supervisors/' + ADMIN, headers: admin }, fake);
  assert.equal(last.status, 409);
  assert.equal(state.admins.length, 1, 'the last supervisor stays');
});

test('the service key is used for the table write and never leaves the Worker', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const res = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: 'user@example.test' }) }, fake);
  assert.equal(res.status, 201);
  const write = fake.calls.find((c) => c.method === 'POST' && c.path.startsWith('/rest/v1/admin_users'));
  assert.equal(write.auth, 'Bearer service-key');
  assert.ok(!JSON.stringify(res.body).includes('service-key'));
});

test('a supervisor who is not the owner can read the list but cannot change it', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const second = { authorization: 'Bearer second-token', 'content-type': 'application/json' };
  const list = await call({ path: '/api/admin/supervisors', headers: second }, fake);
  assert.equal(list.status, 200, 'the list stays readable for every supervisor');
  assert.equal(list.body.canManage, false);
  assert.equal(list.body.items.length, 2);
  const add = await call({ method: 'POST', path: '/api/admin/supervisors', headers: second, body: JSON.stringify({ email: 'user@example.test' }) }, fake);
  assert.equal(add.status, 403);
  const remove = await call({ method: 'DELETE', path: '/api/admin/supervisors/' + ADMIN, headers: second }, fake);
  assert.equal(remove.status, 403);
  assert.equal(state.admins.length, 2, 'nothing was written');
  assert.equal(fake.calls.filter((c) => c.method === 'POST' || c.method === 'DELETE').length, 0, 'no write reached Supabase');
});

test('the owner may add and remove, and the list says so', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const list = await call({ path: '/api/admin/supervisors', headers: admin }, fake);
  assert.equal(list.body.canManage, true);
  assert.equal(list.body.ownerConfigured, true);
  const add = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: 'user@example.test' }) }, fake);
  assert.equal(add.status, 201);
  const remove = await call({ method: 'DELETE', path: '/api/admin/supervisors/' + SECOND, headers: admin }, fake);
  assert.equal(remove.status, 200);
});

test('with no owner configured nobody can manage, and the answer names the missing setting', async () => {
  const state = baseState();
  const fake = makeFake(state);
  const noOwner = { OWNER_ADMIN_EMAILS: '', OWNER_ADMIN_IDS: '' };
  const list = await call({ path: '/api/admin/supervisors', headers: admin }, fake, noOwner);
  assert.equal(list.status, 200);
  assert.equal(list.body.canManage, false);
  // The page tells "you are not the owner" apart from "this deployment has no owner": the list
  // carries the flag, and a write answers with a message that names the setting to add.
  assert.equal(list.body.ownerConfigured, false);
  const add = await call({ method: 'POST', path: '/api/admin/supervisors', headers: admin, body: JSON.stringify({ email: 'user@example.test' }) }, fake, noOwner);
  assert.equal(add.status, 503);
  assert.match(add.body.error, /OWNER_ADMIN_IDS/);
  assert.equal(add.body.ownerConfigured, false);
  const remove = await call({ method: 'DELETE', path: '/api/admin/supervisors/' + SECOND, headers: admin }, fake, noOwner);
  assert.equal(remove.status, 503);
  assert.equal(state.admins.length, 2, 'nothing was written');
});

test('the owner can be named by id, and the email match ignores case', async () => {
  const fake = makeFake(baseState());
  const byId = await call({ path: '/api/admin/supervisors', headers: admin }, fake, { OWNER_ADMIN_EMAILS: '', OWNER_ADMIN_IDS: ADMIN });
  assert.equal(byId.body.canManage, true);
  const byEmail = await call({ path: '/api/admin/supervisors', headers: admin }, fake, { OWNER_ADMIN_EMAILS: 'ADMIN@example.test' });
  assert.equal(byEmail.body.canManage, true);
});
