// Parity test: the same requests are sent to the Railway Node server (server/index.js) and to the
// Worker, both backed by the same fake Supabase. Status, JSON body and every Supabase call made
// (method, path, headers that matter, body) must match, except the documented differences below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleRequest } from './index.js';

const require = createRequire(import.meta.url);
const { createServer } = require('../../server/index.js');

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const L1 = '123e4567-e89b-42d3-a456-426614174000';
const L_MISSING = '223e4567-e89b-42d3-a456-426614174999';
const S1 = '323e4567-e89b-42d3-a456-426614174111';
const TOKENS = { 'good-admin': { id: 'admin-1', email: 'a@example.test' }, 'good-user': { id: 'user-2', email: 'u@example.test' } };

function makeFake(options) {
  const opts = options || {};
  const calls = [];
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    calls.push({
      method: (init && init.method) || 'GET',
      path: target.pathname + target.search,
      apikey: headers.get('apikey'),
      auth: headers.get('authorization'),
      prefer: headers.get('prefer'),
      body: init && init.body ? String(init.body) : null
    });
    const reply = (status, payload) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      arrayBuffer: async () => Buffer.from(JSON.stringify(payload))
    });
    if (target.hostname !== 'uzepglfimareggswjzlf.supabase.co') return reply(500, {});
    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (opts.upstreamDown) return reply(500, {});
    if (target.pathname === '/rest/v1/admin_users') {
      return reply(200, target.search.includes('admin-1') ? [{ user_id: 'admin-1' }] : []);
    }
    if (target.pathname === '/rest/v1/lectures') {
      const method = (init && init.method) || 'GET';
      if (method === 'DELETE') return { ok: true, status: 204, json: async () => null };
      if (method === 'POST') return reply(201, [{ id: L1, ...JSON.parse(init.body) }]);
      if (method === 'PATCH') return target.search.includes(L_MISSING) ? reply(200, []) : reply(200, [{ id: L1, ...JSON.parse(init.body) }]);
      return reply(200, [{ id: L1, title: 'شرح', status: 'published' }]);
    }
    if (target.pathname === '/rest/v1/suggestions') {
      const method = (init && init.method) || 'GET';
      if (method === 'PATCH') return target.search.includes(L_MISSING) ? reply(200, []) : reply(200, [{ id: S1, status: 'REJECTED', priority: 'high', ...JSON.parse(init.body) }]);
      if (target.search.includes('id=eq.' + L_MISSING)) return reply(200, []);
      if (target.search.includes('id=eq.')) return reply(200, [{ id: S1, title: 'اقتراح' }]);
      return reply(200, [{ id: S1, title: 'اقتراح' }]);
    }
    if (target.pathname === '/rest/v1/ai_audit_events') return { ok: true, status: 201, json: async () => null };
    return reply(404, {});
  }
  return { calls, fetchImpl };
}

function norm(value) {
  return JSON.parse(JSON.stringify(value).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TS'));
}

async function viaRailway(req, fake) {
  const server = createServer({
    env: { SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key' },
    fetch: fake.fetchImpl,
    mediaLibrary: { listApproved: async () => [], getApprovedFile: async () => null, start() {}, stop() {} }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port + req.path, {
      method: req.method, headers: req.headers, body: req.body
    });
    return summarize(res);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function viaWorker(req, fake) {
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key', PROXY_SHARED_SECRET: 's' };
  const request = new Request(ORIGIN + req.path, { method: req.method, headers: req.headers, body: req.body });
  return summarize(await handleRequest(request, env, fake.fetchImpl));
}

async function summarize(res) {
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, body: norm(body), allow: res.headers.get('allow') };
}

const bearer = (t) => ({ authorization: 'Bearer ' + t });
const json = { 'content-type': 'application/json' };
const lecture = { title: ' محاضرة جديدة ', description: 'وصف', starts_at: '2026-12-10T18:00:00Z', category: 'دورة', status: 'published', stream_url: 'https://youtube.com/watch?v=x' };

const CASES = [
  ['health', { method: 'GET', path: '/api/health' }],
  ['public lectures', { method: 'GET', path: '/api/lectures' }],
  ['lectures PUT', { method: 'PUT', path: '/api/lectures' }],
  ['session no token', { method: 'GET', path: '/api/admin/session' }],
  ['session bad token', { method: 'GET', path: '/api/admin/session', headers: bearer('nope') }],
  ['session non-admin', { method: 'GET', path: '/api/admin/session', headers: bearer('good-user') }],
  ['session admin', { method: 'GET', path: '/api/admin/session', headers: bearer('good-admin') }],
  ['session POST', { method: 'POST', path: '/api/admin/session', headers: bearer('good-admin') }],
  ['admin lectures', { method: 'GET', path: '/api/admin/lectures', headers: bearer('good-admin') }],
  ['create no auth', { method: 'POST', path: '/api/lectures', headers: json, body: JSON.stringify(lecture) }],
  ['create non-admin', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-user') }, body: JSON.stringify(lecture) }],
  ['create wrong content type', { method: 'POST', path: '/api/lectures', headers: { ...bearer('good-admin'), 'content-type': 'text/plain' }, body: 'x' }],
  ['create bad json', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: '{nope' }],
  ['create too large', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ title: 'x', description: 'y'.repeat(17000) }) }],
  ['create invalid title', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ title: '' }) }],
  ['create unknown field', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ title: 'abc', extra: 1 }) }],
  ['create http url', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ title: 'abc', stream_url: 'http://x.test' }) }],
  ['create ok', { method: 'POST', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify(lecture) }],
  ['patch ok', { method: 'PATCH', path: '/api/lectures/' + L1, headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ status: 'archived', duration_seconds: 3600 }) }],
  ['patch missing', { method: 'PATCH', path: '/api/lectures/' + L_MISSING, headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ status: 'draft' }) }],
  ['patch invalid status', { method: 'PATCH', path: '/api/lectures/' + L1, headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ status: 'live' }) }],
  ['patch no id', { method: 'PATCH', path: '/api/lectures', headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ status: 'draft' }) }],
  ['delete ok', { method: 'DELETE', path: '/api/lectures/' + L1, headers: bearer('good-admin') }],
  ['delete no auth', { method: 'DELETE', path: '/api/lectures/' + L1 }],
  ['delete no id', { method: 'DELETE', path: '/api/lectures', headers: bearer('good-admin') }],
  ['suggestions list', { method: 'GET', path: '/api/admin/suggestions', headers: bearer('good-admin') }],
  ['suggestions list no auth', { method: 'GET', path: '/api/admin/suggestions' }],
  ['suggestions list non-admin', { method: 'GET', path: '/api/admin/suggestions', headers: bearer('good-user') }],
  ['suggestion get', { method: 'GET', path: '/api/admin/suggestions/' + S1, headers: bearer('good-admin') }],
  ['suggestion get missing', { method: 'GET', path: '/api/admin/suggestions/' + L_MISSING, headers: bearer('good-admin') }],
  ['suggestion bad id', { method: 'GET', path: '/api/admin/suggestions/not-an-id', headers: bearer('good-admin') }],
  ['suggestion patch ok', { method: 'PATCH', path: '/api/admin/suggestions/' + S1, headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ status: 'REJECTED', priority: 'high' }) }],
  ['suggestion patch bad status', { method: 'PATCH', path: '/api/admin/suggestions/' + S1, headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ status: 'DONE' }) }],
  ['suggestion patch wrong type', { method: 'PATCH', path: '/api/admin/suggestions/' + S1, headers: { ...bearer('good-admin'), 'content-type': 'text/plain' }, body: 'x' }],
  ['suggestion patch bad json', { method: 'PATCH', path: '/api/admin/suggestions/' + S1, headers: { ...json, ...bearer('good-admin') }, body: '{x' }],
  ['suggestion patch missing', { method: 'PATCH', path: '/api/admin/suggestions/' + L_MISSING, headers: { ...json, ...bearer('good-admin') }, body: JSON.stringify({ priority: 'low' }) }],
  ['suggestions POST', { method: 'POST', path: '/api/admin/suggestions', headers: { ...json, ...bearer('good-admin') }, body: '{}' }]
];

for (const [name, req, fakeOptions] of CASES) {
  test('parity: ' + name, async () => {
    const railFake = makeFake(fakeOptions);
    const workerFake = makeFake(fakeOptions);
    const rail = await viaRailway(req, railFake);
    const worker = await viaWorker(req, workerFake);
    if (process.env.PARITY_DEBUG) console.log(name, rail.status, JSON.stringify(rail.body).slice(0, 90), railFake.calls.length);
    assert.deepEqual(worker, rail);
    assert.deepEqual(norm(workerFake.calls), norm(railFake.calls));
  });
}

test('documented difference: admin GET /api/lectures/:id is not a delete on the Worker', async () => {
  const req = { method: 'GET', path: '/api/lectures/' + L1, headers: bearer('good-admin') };
  const railFake = makeFake();
  const workerFake = makeFake();
  const rail = await viaRailway(req, railFake);
  const worker = await viaWorker(req, workerFake);
  assert.equal(rail.status, 200);
  assert.ok(railFake.calls.some((c) => c.method === 'DELETE'), 'Railway deletes the row on a GET (existing bug)');
  assert.equal(worker.status, 405);
  assert.ok(!workerFake.calls.some((c) => c.method === 'DELETE'));
});

test('public lectures are cached for anonymous GET and not for credentialed GET', async () => {
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
  const anon = await handleRequest(new Request(ORIGIN + '/api/lectures'), env, makeFake().fetchImpl);
  assert.equal(anon.headers.get('cache-control'), 'public, max-age=120, s-maxage=120');
  const withAuth = await handleRequest(new Request(ORIGIN + '/api/lectures', { headers: bearer('good-admin') }), env, makeFake().fetchImpl);
  assert.equal(withAuth.headers.get('cache-control'), 'no-store');
});

test('falls back to Railway while the public Supabase key is not set on the Worker', async () => {
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'service-key', API_BACKEND_URL: 'https://haress-production.up.railway.app', PROXY_SHARED_SECRET: 's' };
  const hosts = [];
  const fetchImpl = async (url) => { hosts.push(new URL(String(url)).hostname); return new Response('{"items":[]}', { status: 200 }); };
  for (const path of ['/api/lectures', '/api/health', '/api/admin/session', '/api/admin/suggestions']) {
    hosts.length = 0;
    await handleRequest(new Request(ORIGIN + path), env, fetchImpl);
    assert.deepEqual(hosts, ['haress-production.up.railway.app'], path);
  }
});

test('service key never appears in a Worker response', async () => {
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key-secret' };
  for (const [, req] of CASES) {
    const res = await handleRequest(new Request(ORIGIN + req.path, { method: req.method, headers: req.headers, body: req.body }), env, makeFake().fetchImpl);
    const text = await res.text();
    assert.ok(!text.includes('service-key-secret'));
  }
});

// A Supabase failure on the Worker must never take a route down: the request continues to Railway.
const FALLBACK_ENV = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  API_BACKEND_URL: 'https://haress-production.up.railway.app',
  PROXY_SHARED_SECRET: 's'
};

function mixedFetch(supabaseBehaviour) {
  const hosts = [];
  const fetchImpl = async (url, init) => {
    const target = new URL(String(url));
    hosts.push(target.hostname);
    if (target.hostname === 'uzepglfimareggswjzlf.supabase.co') return supabaseBehaviour(target, init);
    return new Response(JSON.stringify({ items: [{ id: 'from-railway' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { hosts, fetchImpl };
}

test('falls back to Railway when Supabase answers the public lectures call with an error', async () => {
  const { hosts, fetchImpl } = mixedFetch(async () => new Response('upstream boom', { status: 500 }));
  const res = await handleRequest(new Request(ORIGIN + '/api/lectures'), FALLBACK_ENV, fetchImpl);
  assert.equal(res.status, 200);
  assert.deepEqual(hosts, ['uzepglfimareggswjzlf.supabase.co', 'haress-production.up.railway.app']);
  assert.deepEqual(await res.json(), { items: [{ id: 'from-railway' }] });
});

test('falls back to Railway when the public lectures fetch throws', async () => {
  const { hosts, fetchImpl } = mixedFetch(async () => { throw new TypeError('fetch failed'); });
  const res = await handleRequest(new Request(ORIGIN + '/api/lectures'), FALLBACK_ENV, fetchImpl);
  assert.equal(res.status, 200);
  assert.deepEqual(hosts, ['uzepglfimareggswjzlf.supabase.co', 'haress-production.up.railway.app']);
});

test('falls back to Railway for admin routes when the Supabase data call fails', async () => {
  const { hosts, fetchImpl } = mixedFetch(async (target) => {
    if (target.pathname === '/auth/v1/user') return new Response(JSON.stringify(TOKENS['good-admin']), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('boom', { status: 500 });
  });
  const res = await handleRequest(new Request(ORIGIN + '/api/admin/suggestions', { headers: bearer('good-admin') }), FALLBACK_ENV, fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(hosts[hosts.length - 1], 'haress-production.up.railway.app');
});

test('documented difference: a failed Supabase lectures call falls back to Railway on the Worker', async () => {
  const rail = await viaRailway({ method: 'GET', path: '/api/lectures' }, makeFake({ upstreamDown: true }));
  assert.equal(rail.status, 502, 'Railway still answers 502 when its own Supabase call fails');
  const { hosts, fetchImpl } = mixedFetch(async () => new Response('boom', { status: 500 }));
  const res = await handleRequest(new Request(ORIGIN + '/api/lectures'), FALLBACK_ENV, fetchImpl);
  assert.equal(res.status, 200, 'the Worker serves the schedule from Railway instead of failing');
  assert.equal(hosts[hosts.length - 1], 'haress-production.up.railway.app');
});

test('production suggestion submission falls back to Railway when the Supabase config is incomplete', async () => {
  const env = { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE, API_BACKEND_URL: 'https://haress-production.up.railway.app', PROXY_SHARED_SECRET: 's' };
  const hosts = [];
  const fetchImpl = async (url) => {
    hosts.push(new URL(String(url)).hostname);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const res = await handleRequest(new Request(ORIGIN + '/api/suggestions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), env, fetchImpl);
  assert.deepEqual(hosts, ['haress-production.up.railway.app']);
  assert.notEqual(res.status, 503);
});

test('the public lectures read calls fetch with no foreign this (workerd: Illegal invocation)', async () => {
  // workerd throws "Illegal invocation: function called with incorrect `this` reference" when the
  // injected fetch is called as a property of another object. Node's fetch does not care, so this
  // stub reproduces the runtime rule.
  const hosts = [];
  const strictFetch = function (url) {
    if (this !== undefined) throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
    hosts.push(new URL(String(url)).hostname);
    return Promise.resolve(new Response(JSON.stringify([{ id: 'L1', title: 'شرح', status: 'published' }]), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  const res = await handleRequest(new Request(ORIGIN + '/api/lectures'), FALLBACK_ENV, strictFetch);
  assert.equal(res.status, 200);
  assert.deepEqual(hosts, ['uzepglfimareggswjzlf.supabase.co'], 'served from Supabase, with no fallback to Railway');
});
