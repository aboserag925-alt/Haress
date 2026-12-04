// Parity test for the AI approval route: same requests to the Railway Node server and to the Worker,
// same fake Supabase. Responses and every Supabase call must match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleRequest } from './index.js';
import { resetApprovalRateLimit } from './approval-api.js';

const require = createRequire(import.meta.url);
const { createServer } = require('../../server/index.js');

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const T1 = '123e4567-e89b-42d3-a456-426614174000';
const PATH = '/api/admin/ai/tasks/' + T1 + '/approval';
const TOKENS = { 'good-admin': { id: 'admin-1' }, 'good-user': { id: 'user-2' } };

function makeFake(opts) {
  const calls = [];
  const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload, arrayBuffer: async () => Buffer.from(JSON.stringify(payload)) });
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    calls.push({ method: (init && init.method) || 'GET', path: target.pathname + target.search, apikey: headers.get('apikey'), auth: headers.get('authorization'), body: init && init.body ? String(init.body) : null });
    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (target.pathname === '/rest/v1/admin_users') return reply(200, target.search.includes('admin-1') ? [{ user_id: 'admin-1' }] : []);
    if (target.pathname === '/rest/v1/rpc/record_ai_approval') return (opts && opts.rpcFails) ? reply(400, {}) : reply(200, 'approval-row-1');
    return reply(404, {});
  }
  return { calls, fetchImpl };
}

async function summarize(res) {
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, body, allow: res.headers.get('allow') };
}

async function viaRailway(req, fake) {
  const server = createServer({
    env: { SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key' },
    fetch: fake.fetchImpl,
    mediaLibrary: { listApproved: async () => [], start() {}, stop() {} }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await summarize(await fetch('http://127.0.0.1:' + server.address().port + req.path, { method: req.method, headers: req.headers, body: req.body }));
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function viaWorker(req, fake) {
  resetApprovalRateLimit();
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key', PROXY_SHARED_SECRET: 's' };
  return summarize(await handleRequest(new Request(ORIGIN + req.path, { method: req.method, headers: req.headers, body: req.body }), env, fake.fetchImpl));
}

const auth = { authorization: 'Bearer good-admin', 'content-type': 'application/json' };
const ok = { action: 'IMPLEMENT', decision: 'APPROVED', reason: 'موافقة' };
const post = (headers, body, path) => ({ method: 'POST', path: path || PATH, headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

const CASES = [
  ['GET', { method: 'GET', path: PATH, headers: auth }],
  ['no auth', post({ 'content-type': 'application/json' }, ok)],
  ['bad token', post({ authorization: 'Bearer nope', 'content-type': 'application/json' }, ok)],
  ['non-admin', post({ authorization: 'Bearer good-user', 'content-type': 'application/json' }, ok)],
  ['wrong content type', post({ authorization: 'Bearer good-admin', 'content-type': 'text/plain' }, 'x')],
  ['approve implement', post(auth, ok)],
  ['approve merge no reason', post(auth, { action: 'MERGE', decision: 'APPROVED' })],
  ['reject needs reason', post(auth, { action: 'IMPLEMENT', decision: 'REJECTED' })],
  ['reject with reason', post(auth, { action: 'MERGE', decision: 'REJECTED', reason: 'لا' })],
  ['client supplies actor', post(auth, { ...ok, actorUserId: 'attacker', approved: true })],
  ['bad action', post(auth, { action: 'DELETE', decision: 'APPROVED' })],
  ['non-string reason', post(auth, { action: 'MERGE', decision: 'APPROVED', reason: 5 })],
  ['array body', post(auth, '[]')],
  ['bad json', post(auth, '{x')],
  ['too large', post(auth, JSON.stringify({ ...ok, reason: 'r'.repeat(5000) }))],
  ['reason cut to 1000', post(auth, { ...ok, reason: 'ر'.repeat(1500) })],
  ['rpc fails', post(auth, ok), { rpcFails: true }]
];

for (const [name, req, options] of CASES) {
  test('parity: approval ' + name, async () => {
    const railFake = makeFake(options);
    const workerFake = makeFake(options);
    const rail = await viaRailway(req, railFake);
    const worker = await viaWorker(req, workerFake);
    if (process.env.PARITY_DEBUG) console.log('approval', name, rail.status, JSON.stringify(rail.body).slice(0, 80), railFake.calls.length);
    assert.deepEqual(worker, rail);
    assert.deepEqual(workerFake.calls, railFake.calls);
  });
}

test('approver comes from the verified identity and the rpc runs with the service key', async () => {
  const fake = makeFake();
  const res = await viaWorker(post(auth, ok), fake);
  assert.equal(res.status, 200);
  const rpc = fake.calls.find((c) => c.path === '/rest/v1/rpc/record_ai_approval');
  assert.equal(JSON.parse(rpc.body).p_actor_user_id, 'admin-1');
  assert.equal(rpc.auth, 'Bearer service-key');
});

test('sixth attempt from one address is rate limited like Railway (5 per window)', async () => {
  resetApprovalRateLimit();
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
  const statuses = [];
  for (let i = 0; i < 6; i += 1) {
    const req = new Request(ORIGIN + PATH, { method: 'POST', headers: { ...auth, 'cf-connecting-ip': '203.0.113.7' }, body: JSON.stringify(ok) });
    statuses.push((await handleRequest(req, env, makeFake().fetchImpl)).status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
});

test('answers 404 while the public Supabase key is not set, without reaching Railway', async () => {
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'service-key', API_BACKEND_URL: 'https://haress-production.up.railway.app', PROXY_SHARED_SECRET: 's' };
  const hosts = [];
  const fetchImpl = async (url) => { hosts.push(new URL(String(url)).hostname); return new Response('{}', { status: 200 }); };
  const res = await handleRequest(new Request(ORIGIN + PATH, { method: 'POST', headers: auth, body: JSON.stringify(ok) }), env, fetchImpl);
  assert.deepEqual(hosts, []);
  assert.equal(res.status, 404);
});
