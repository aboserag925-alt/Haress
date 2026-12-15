import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleRequest, SECURITY_HEADERS } from './index.js';

const require = createRequire(import.meta.url);
const serverHeaders = require('../../server/security-headers.js');

function capturingFetch() {
  const captured = {};
  const fetchImpl = async (url, init) => {
    captured.url = url;
    captured.headers = init.headers;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return { captured, fetchImpl };
}

// No route forwards to an external backend any more. The one outbound proxy left is the
// Supabase Edge Function one, and it must never carry visitor-supplied routing headers upstream.
const env = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: 'https://uzepglfimareggswjzlf.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_only',
  PROXY_SHARED_SECRET: 'worker-secret'
};
const PROXIED_PATH = '/api/suggestions';

function suggestionRequest(headers) {
  return new Request('https://site.example' + PROXIED_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: '{}'
  });
}

describe('Worker: visitor headers never reach the upstream', () => {
  it('drops a visitor-supplied x-client-ip and x-proxy-secret', async () => {
    const { captured, fetchImpl } = capturingFetch();
    await handleRequest(suggestionRequest({ 'x-client-ip': '1.2.3.4', 'x-proxy-secret': 'guess' }), env, fetchImpl);
    assert.match(String(captured.url), /supabase\.co/);
    assert.equal(captured.headers.get('x-client-ip'), null);
    assert.equal(captured.headers.get('x-proxy-secret'), null);
  });

  it('never adds the proxy secret or the visitor IP to the upstream request', async () => {
    const { captured, fetchImpl } = capturingFetch();
    await handleRequest(suggestionRequest({ 'cf-connecting-ip': '203.0.113.7' }), env, fetchImpl);
    assert.match(String(captured.url), /supabase\.co/);
    for (const name of ['x-proxy-secret', 'x-client-ip', 'cf-connecting-ip']) {
      assert.equal(captured.headers.get(name), null, name);
    }
  });
});

describe('Worker: security headers on static assets', () => {
  it('adds CSP, HSTS and the other headers to asset responses', async () => {
    const assets = { fetch: async () => new Response('<html></html>', { status: 200 }) };
    const response = await handleRequest(new Request('https://site.example/app/'), { ASSETS: assets });
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      assert.equal(response.headers.get(name), value, name);
    }
    assert.equal(response.status, 200);
  });

  it('keeps the CSP identical to the Node server policy', () => {
    assert.equal(SECURITY_HEADERS['Content-Security-Policy'], serverHeaders.CONTENT_SECURITY_POLICY);
    assert.equal(SECURITY_HEADERS['Permissions-Policy'], serverHeaders.PERMISSIONS_POLICY);
  });
});
