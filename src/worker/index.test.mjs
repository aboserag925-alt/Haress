import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, isSecureBackendUrl } from './index.js';

function makeRequest(url, options = {}) {
  return new Request(url, {
    method: options.method || 'GET',
    headers: options.headers || {},
    body: options.body !== undefined ? options.body : null
  });
}

async function jsonBody(response) {
  const text = await response.text();
  return JSON.parse(text);
}

describe('isSecureBackendUrl', () => {
  it('يقبل عناوين https', () => {
    assert.equal(isSecureBackendUrl('https://backend.example.com'), true);
  });
  it('يرفض القيم الفارغة أو غير النصية', () => {
    assert.equal(isSecureBackendUrl(''), false);
    assert.equal(isSecureBackendUrl(null), false);
    assert.equal(isSecureBackendUrl(undefined), false);
  });
  it('يرفض عناوين http باستثناء localhost', () => {
    assert.equal(isSecureBackendUrl('http://evil.com'), false);
    assert.equal(isSecureBackendUrl('http://localhost:8080'), true);
  });
  it('يرضح عناوين النطاقات غير الصالحة', () => {
    assert.equal(isSecureBackendUrl('not-a-url'), false);
    assert.equal(isSecureBackendUrl('https://user:pass@backend.example.com'), false);
    assert.equal(isSecureBackendUrl('https://backend.example.com/internal'), false);
    assert.equal(isSecureBackendUrl('https://backend.example.com/?token=x'), false);
    assert.equal(isSecureBackendUrl('https://backend.example.com/#fragment'), false);
  });
});

describe('Haress Worker: /api/* routing without a catch-all proxy', () => {
  const env = { API_BACKEND_URL: 'https://backend.example.com', PROXY_SHARED_SECRET: 'worker-secret' };
  const forbiddenFetch = async () => {
    throw new Error('no backend call is allowed on this path');
  };

  it('answers an unknown /api path with a native 404 and never calls a backend', async () => {
    const res = await handleRequest(makeRequest('https://worker.example/api/zzz-not-a-route'), env, forbiddenFetch);
    assert.equal(res.status, 404);
    const body = await jsonBody(res);
    assert.match(body.error, /غير موجودة/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  for (const route of ['/api/admin/audit', '/api/broadcast']) {
    it('answers ' + route + ' natively with 404 instead of hopping to Railway', async () => {
      const res = await handleRequest(makeRequest('https://worker.example' + route), env, forbiddenFetch);
      assert.equal(res.status, 404);
    });
  }

  it('keeps /api/admin/lookup as a POST-only native route, 405 for GET and never a backend hop', async () => {
    const res = await handleRequest(makeRequest('https://worker.example/api/admin/lookup'), env, forbiddenFetch);
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'POST');
  });

  it('keeps the backend URL out of the 404 body and headers', async () => {
    const secretEnv = { API_BACKEND_URL: 'https://secret-backend.example.com' };
    const res = await handleRequest(makeRequest('https://worker.example/api/health'), secretEnv, forbiddenFetch);
    assert.equal(res.status, 404);
    const text = await res.text();
    assert.equal(text.includes('secret-backend'), false);
    for (const [, value] of res.headers.entries()) {
      assert.equal(String(value).includes('secret-backend'), false);
    }
  });

  it('does not route non-/api paths to any backend', async () => {
    const res = await handleRequest(makeRequest('https://worker.example/other.html'), env, forbiddenFetch);
    assert.equal(res.status, 404);
  });

  it('keeps the recovered library proxy, with query params and the real client IP only', async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = { url: String(url), headers: Object.fromEntries(new Headers(init.headers).entries()) };
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const libraryEnv = {
      DEPLOYMENT_ENV: 'production',
      LIBRARY_BACKEND_URL: 'https://haress-production.up.railway.app',
      PROXY_SHARED_SECRET: 'worker-secret'
    };
    const res = await handleRequest(
      makeRequest('https://worker.example/api/library?category=lectures&page=2', {
        headers: { 'cf-connecting-ip': '203.0.113.9', 'x-client-ip': '198.51.100.77' }
      }),
      libraryEnv,
      fetchImpl
    );
    assert.equal(res.status, 200);
    assert.equal(captured.url, 'https://haress-production.up.railway.app/api/library?category=lectures&page=2');
    assert.equal(captured.headers['x-client-ip'], '203.0.113.9');
    assert.equal(captured.headers['x-proxy-secret'], undefined);
  });

  it('refuses the library proxy when the configured origin is not the recovered one', async () => {
    const res = await handleRequest(
      makeRequest('https://worker.example/api/library'),
      { DEPLOYMENT_ENV: 'production', LIBRARY_BACKEND_URL: 'https://evil.example.com' },
      forbiddenFetch
    );
    assert.equal(res.status, 503);
  });
});


describe('Haress Worker: Supabase Edge Function preview routing', () => {
  const env = {
    DEPLOYMENT_ENV: 'preview',
    SUPABASE_URL: 'https://bevyztwoijjzfngutnys.supabase.co'
  };

  it('routes public lecture reads to the test Supabase Function and injects only the publishable key', async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = { url: String(url), headers: Object.fromEntries(init.headers.entries()), method: init.method };
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const req = makeRequest('https://preview.example/api/lectures?limit=10', { headers: { origin: 'https://preview.example', apikey: 'sb_publishable_test_only' } });
    const res = await handleRequest(req, env, fetchImpl);
    assert.equal(res.status, 200);
    assert.equal(captured.url, 'https://bevyztwoijjzfngutnys.supabase.co/functions/v1/lectures-admin/lectures?limit=10');
    assert.equal(captured.headers.apikey, 'sb_publishable_test_only');
    assert.equal(captured.headers.authorization, undefined);
    assert.equal(captured.method, 'GET');
  });

  it("forwards the signed-in user JWT for administrator lecture writes", async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = { url: String(url), headers: Object.fromEntries(init.headers.entries()), method: init.method, body: await new Response(init.body).text() };
      return new Response(JSON.stringify({ item: { id: '00000000-0000-4000-8000-000000000001' } }), { status: 201 });
    };
    const req = makeRequest('https://preview.example/api/lectures', {
      method: 'POST',
      headers: { origin: 'https://preview.example', apikey: 'sb_publishable_test_only', authorization: 'Bearer signed-user-jwt', 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'اختبار' })
    });
    const res = await handleRequest(req, env, fetchImpl);
    assert.equal(res.status, 201);
    assert.equal(captured.url, 'https://bevyztwoijjzfngutnys.supabase.co/functions/v1/lectures-admin/lectures');
    assert.equal(captured.headers.authorization, 'Bearer signed-user-jwt');
    assert.equal(captured.headers.apikey, 'sb_publishable_test_only');
    assert.match(captured.body, /اختبار/);
  });

  it('routes public suggestion submissions to the Turnstile-protected test Function', async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = {
        url: String(url),
        method: init.method,
        headers: Object.fromEntries(init.headers.entries()),
        body: await new Response(init.body).text()
      };
      return new Response(JSON.stringify({ item: { id: 'suggestion-test' } }), { status: 201 });
    };
    const payload = { category: 'bug', title: 'مشكلة في البحث', description: 'البحث لا يعرض النتائج المطلوبة', turnstileToken: 'one-time-turnstile-token' };
    const req = makeRequest('https://preview.example/api/suggestions', {
      method: 'POST',
      headers: { origin: 'https://preview.example', apikey: 'sb_publishable_test_only', 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const res = await handleRequest(req, env, fetchImpl);
    assert.equal(res.status, 201);
    assert.equal(captured.url, 'https://bevyztwoijjzfngutnys.supabase.co/functions/v1/submit-suggestion');
    assert.equal(captured.method, 'POST');
    assert.equal(captured.headers.apikey, 'sb_publishable_test_only');
    assert.equal(captured.headers.origin, 'https://preview.example');
    assert.deepEqual(JSON.parse(captured.body), payload);
  });

  it('routes administrator suggestion reads to the admin-operations Function', async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = { url: String(url), headers: Object.fromEntries(init.headers.entries()), method: init.method };
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    };
    const req = makeRequest('https://preview.example/api/admin/suggestions', {
      headers: { origin: 'https://preview.example', apikey: 'sb_publishable_test_only', authorization: 'Bearer signed-user-jwt' }
    });
    const res = await handleRequest(req, env, fetchImpl);
    assert.equal(res.status, 200);
    assert.equal(captured.url, 'https://bevyztwoijjzfngutnys.supabase.co/functions/v1/admin-operations/admin/suggestions');
    assert.equal(captured.headers.authorization, 'Bearer signed-user-jwt');
    assert.equal(captured.headers.apikey, 'sb_publishable_test_only');
  });

  it('routes AI approval requests to admin-operations without changing the signed JWT', async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = { url: String(url), headers: Object.fromEntries(init.headers.entries()), method: init.method };
      return new Response(JSON.stringify({ approvalId: 'approval-test' }), { status: 200 });
    };
    const req = makeRequest('https://preview.example/api/admin/ai/tasks/123e4567-e89b-42d3-a456-426614174000/approval', {
      method: 'POST',
      headers: { origin: 'https://preview.example', apikey: 'sb_publishable_test_only', authorization: 'Bearer signed-user-jwt', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'IMPLEMENT', decision: 'APPROVED' })
    });
    const res = await handleRequest(req, env, fetchImpl);
    assert.equal(res.status, 200);
    assert.equal(captured.url, 'https://bevyztwoijjzfngutnys.supabase.co/functions/v1/admin-operations/admin/ai/tasks/123e4567-e89b-42d3-a456-426614174000/approval');
    assert.equal(captured.method, 'POST');
    assert.equal(captured.headers.authorization, 'Bearer signed-user-jwt');
  });

  it('fails closed when preview Supabase configuration is incomplete', async () => {
    const req = makeRequest('https://preview.example/api/admin/session');
    const res = await handleRequest(req, { DEPLOYMENT_ENV: 'preview' }, async () => {
      throw new Error('network should not be called');
    });
    assert.equal(res.status, 503);
  });

  it('answers a 404 instead of contacting production Supabase when its dependencies are not configured', async () => {
    const productionEnv = {
      DEPLOYMENT_ENV: 'production',
      SUPABASE_URL: 'https://uzepglfimareggswjzlf.supabase.co'
    };
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/lectures', {
      headers: { apikey: 'sb_publishable_test_only' }
    });
    const res = await handleRequest(req, productionEnv, async () => {
      throw new Error('production Supabase must not be contacted before its dependencies are deployed');
    });
    assert.equal(res.status, 404);
  });

  it('answers 404 for a preview Supabase URL in production without making a network request', async () => {
    const unsafeEnv = {
      DEPLOYMENT_ENV: 'production',
      SUPABASE_URL: 'https://bevyztwoijjzfngutnys.supabase.co'
    };
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/lectures', {
      headers: { apikey: 'sb_publishable_test_only' }
    });
    const res = await handleRequest(req, unsafeEnv, async () => {
      throw new Error('preview project must never be contacted from production');
    });
    assert.equal(res.status, 404);
  });

  it('rejects a production Supabase URL in preview without making a network request', async () => {
    const unsafeEnv = { ...env, SUPABASE_URL: 'https://uzepglfimareggswjzlf.supabase.co' };
    const req = makeRequest('https://preview.example/api/lectures', { headers: { apikey: 'sb_publishable_test_only' } });
    const res = await handleRequest(req, unsafeEnv, async () => {
      throw new Error('production project must never be contacted from preview');
    });
    assert.equal(res.status, 503);
  });

  it('does not route unrelated APIs to the lectures Function', async () => {
    const req = makeRequest('https://preview.example/api/library');
    const res = await handleRequest(req, env, async () => new Response('unused'));
    assert.equal(res.status, 404);
  });
});

describe('Haress Worker: backend failure', () => {
  it('answers 502 when the library proxy cannot reach its origin', async () => {
    const res = await handleRequest(
      makeRequest('https://worker.example/api/library'),
      { DEPLOYMENT_ENV: 'production', LIBRARY_BACKEND_URL: 'https://haress-production.up.railway.app' },
      async () => { throw new Error('network down'); }
    );
    assert.equal(res.status, 502);
  });

  it('never turns an unknown /api path into a backend failure', async () => {
    const res = await handleRequest(
      makeRequest('https://worker.example/api/nope'),
      {},
      async () => { throw new Error('network down'); }
    );
    assert.equal(res.status, 404);
  });
});


describe('production routing with API_BACKEND_URL', () => {
  const productionEnv = {
    DEPLOYMENT_ENV: 'production',
    SUPABASE_URL: 'https://uzepglfimareggswjzlf.supabase.co',
    API_BACKEND_URL: 'https://haress-production.up.railway.app',
    PROXY_SHARED_SECRET: 'test-shared-secret'
  };
  it('serves /api/lectures from the Worker itself, never from Railway', async () => {
    let capturedUrl = '';
    const configuredEnv = { ...productionEnv, SUPABASE_SERVICE_ROLE_KEY: 'service-role-key', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_from_worker_binding' };
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/lectures', {
      headers: { 'cf-connecting-ip': '203.0.113.9' }
    });
    const res = await handleRequest(req, configuredEnv, async (url) => {
      capturedUrl = String(url);
      return new Response('{"items":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    assert.equal(res.status, 200);
    assert.match(capturedUrl, /supabase\.co/);
    assert.doesNotMatch(capturedUrl, /railway/);
  });

  it('answers /api/lectures with a native 404 rather than a Railway hop when the Supabase key is missing', async () => {
    const res = await handleRequest(
      makeRequest('https://hares.aboserag925.workers.dev/api/lectures'),
      { ...productionEnv, SUPABASE_SERVICE_ROLE_KEY: 'service-role-key', SUPABASE_PUBLISHABLE_KEY: '' },
      async () => { throw new Error('no backend call is allowed'); }
    );
    assert.equal(res.status, 404);
  });

  it('routes production public suggestions only to submit-suggestion and never to the Node backend', async () => {
    let captured;
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/suggestions', {
      method: 'POST',
      headers: { origin: 'https://hares.aboserag925.workers.dev', apikey: 'sb_publishable_test_only', 'content-type': 'application/json' },
      body: '{}'
    });
    const res = await handleRequest(req, productionEnv, async (url, init) => {
      captured = { url: String(url), method: init.method, headers: new Headers(init.headers), body: await new Response(init.body).text() };
      return new Response(JSON.stringify({ error: 'بيانات الطلب غير صالحة.' }), { status: 400 });
    });
    assert.equal(res.status, 400);
    assert.equal(captured.url, 'https://uzepglfimareggswjzlf.supabase.co/functions/v1/submit-suggestion');
    assert.equal(captured.method, 'POST');
    assert.equal(captured.headers.get('apikey'), 'sb_publishable_test_only');
    assert.equal(captured.headers.get('origin'), 'https://hares.aboserag925.workers.dev');
    assert.equal(captured.headers.get('x-proxy-secret'), null);
    assert.equal(captured.body, '{}');
  });

  it('injects the production Worker publishable key when the browser omits apikey', async () => {
    let captured;
    const configuredEnv = { ...productionEnv, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_from_worker_binding' };
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/suggestions', {
      method: 'POST',
      headers: { origin: 'https://hares.aboserag925.workers.dev', 'content-type': 'application/json' },
      body: '{}'
    });
    const res = await handleRequest(req, configuredEnv, async (url, init) => {
      captured = { url: String(url), headers: new Headers(init.headers), body: await new Response(init.body).text() };
      return new Response(JSON.stringify({ error: 'بيانات الطلب غير صالحة.' }), { status: 400 });
    });
    assert.equal(res.status, 400);
    assert.equal(captured.url, 'https://uzepglfimareggswjzlf.supabase.co/functions/v1/submit-suggestion');
    assert.equal(captured.headers.get('apikey'), 'sb_publishable_from_worker_binding');
    assert.equal(captured.body, '{}');
  });

  it('prefers the configured Worker publishable key over a client-supplied apikey', async () => {
    let captured;
    const configuredEnv = { ...productionEnv, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_from_worker_binding' };
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/suggestions', {
      method: 'POST',
      headers: { origin: 'https://hares.aboserag925.workers.dev', apikey: 'sb_publishable_wrong_client_key', 'content-type': 'application/json' },
      body: '{}'
    });
    const res = await handleRequest(req, configuredEnv, async (url, init) => {
      captured = new Headers(init.headers);
      return new Response(JSON.stringify({ error: 'بيانات الطلب غير صالحة.' }), { status: 400 });
    });
    assert.equal(res.status, 400);
    assert.equal(captured.get('apikey'), 'sb_publishable_from_worker_binding');
  });

  it('forwards production suggestions CORS preflight without requiring an apikey header', async () => {
    let captured;
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/suggestions', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://hares.aboserag925.workers.dev',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'apikey,content-type'
      }
    });
    const res = await handleRequest(req, productionEnv, async (url, init) => {
      captured = { url: String(url), method: init.method, headers: new Headers(init.headers) };
      return new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Origin': 'https://hares.aboserag925.workers.dev',
        'Access-Control-Allow-Methods': 'POST,OPTIONS'
      }});
    });
    assert.equal(res.status, 204);
    assert.equal(captured.url, 'https://uzepglfimareggswjzlf.supabase.co/functions/v1/submit-suggestion');
    assert.equal(captured.method, 'OPTIONS');
    assert.equal(captured.headers.get('apikey'), null);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://hares.aboserag925.workers.dev');
  });

  it('answers production admin suggestion reads natively, without Railway or the submission Function', async () => {
    let called = 0;
    const configuredEnv = { ...productionEnv, SUPABASE_SERVICE_ROLE_KEY: 'service-role-key', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_from_worker_binding' };
    const req = makeRequest('https://hares.aboserag925.workers.dev/api/admin/suggestions', {
      headers: { origin: 'https://hares.aboserag925.workers.dev', apikey: 'sb_publishable_test_only' }
    });
    const res = await handleRequest(req, configuredEnv, async () => {
      called += 1;
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    assert.equal(res.status, 403);
    assert.equal(called, 0);
  });
});