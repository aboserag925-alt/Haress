import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { AUTH_ERRORS } from './auth-gate.js';

const SITE = 'https://horrass96.com';
const baseEnv = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  TURNSTILE_SECRET_KEY: 'ts-secret'
};

function post(path, body, headers = {}) {
  return new Request(SITE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

function makeFetch({ turnstile, gotrue }) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://challenges.cloudflare.com/')) {
      return new Response(JSON.stringify(turnstile), { status: 200 });
    }
    const g = gotrue || { status: 200, body: {} };
    return new Response(JSON.stringify(g.body), { status: g.status });
  };
  return { calls, fetchImpl };
}

const goodTs = { success: true, action: 'auth', hostname: 'horrass96.com' };
const creds = { email: 'a@b.com', password: 'longenough1', turnstileToken: 'tok' };

describe('auth gate: login', () => {
  it('verifies Turnstile first, then calls Supabase password grant and returns the session', async () => {
    const { calls, fetchImpl } = makeFetch({ turnstile: goodTs, gotrue: { status: 200, body: { access_token: 'a', refresh_token: 'r', user: { id: '1' } } } });
    const res = await handleRequest(post('/api/auth/login', creds), baseEnv, fetchImpl);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).access_token, 'a');
    assert.match(calls[0].url, /turnstile\/v0\/siteverify/);
    assert.equal(calls[1].url, 'https://proj.supabase.co/auth/v1/token?grant_type=password');
    assert.equal(calls[1].init.headers.apikey, 'sb_publishable_test');
    assert.ok(!String(calls[1].init.body).includes('turnstile'), 'token is never forwarded to Supabase');
    assert.ok(calls[0].init.body.includes('secret=ts-secret'));
  });

  it('never reaches Supabase when the token is missing', async () => {
    const { calls, fetchImpl } = makeFetch({ turnstile: goodTs });
    const res = await handleRequest(post('/api/auth/login', { ...creds, turnstileToken: '' }), baseEnv, fetchImpl);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, AUTH_ERRORS.turnstileMissing);
    assert.equal(calls.length, 0);
  });

  it('rejects a token Cloudflare refuses, with an Arabic error and no Supabase call', async () => {
    const { calls, fetchImpl } = makeFetch({ turnstile: { success: false, 'error-codes': ['invalid-input-response'] } });
    const res = await handleRequest(post('/api/auth/login', creds), baseEnv, fetchImpl);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'فشل التحقق الأمني. أعد المحاولة.');
    assert.equal(calls.length, 1);
  });

  it('rejects a token issued for another action or hostname', async () => {
    for (const ts of [{ success: true, action: 'submit_question', hostname: 'horrass96.com' }, { success: true, action: 'auth', hostname: 'evil.example' }]) {
      const { calls, fetchImpl } = makeFetch({ turnstile: ts });
      const res = await handleRequest(post('/api/auth/login', creds), baseEnv, fetchImpl);
      assert.equal(res.status, 403);
      assert.equal(calls.length, 1);
    }
  });

  it('fails closed with 503 when the Turnstile secret is not configured', async () => {
    const { calls, fetchImpl } = makeFetch({ turnstile: goodTs });
    const env = { ...baseEnv }; delete env.TURNSTILE_SECRET_KEY;
    const res = await handleRequest(post('/api/auth/login', creds), env, fetchImpl);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, AUTH_ERRORS.turnstileUnavailable);
    assert.equal(calls.length, 0);
  });

  it('maps wrong credentials and unconfirmed email to Arabic messages', async () => {
    let r = makeFetch({ turnstile: goodTs, gotrue: { status: 400, body: { error_code: 'invalid_credentials', msg: 'Invalid login credentials' } } });
    let res = await handleRequest(post('/api/auth/login', creds), baseEnv, r.fetchImpl);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, AUTH_ERRORS.badCredentials);
    r = makeFetch({ turnstile: goodTs, gotrue: { status: 400, body: { error_code: 'email_not_confirmed' } } });
    res = await handleRequest(post('/api/auth/login', creds), baseEnv, r.fetchImpl);
    assert.equal((await res.json()).error, AUTH_ERRORS.emailNotConfirmed);
  });

  it('refuses a foreign Origin and non-POST', async () => {
    const { fetchImpl } = makeFetch({ turnstile: goodTs });
    let res = await handleRequest(post('/api/auth/login', creds, { Origin: 'https://evil.example' }), baseEnv, fetchImpl);
    assert.equal(res.status, 403);
    res = await handleRequest(new Request(SITE + '/api/auth/login'), baseEnv, fetchImpl);
    assert.equal(res.status, 405);
  });

  it('rejects malformed bodies before any network call', async () => {
    const { calls, fetchImpl } = makeFetch({ turnstile: goodTs });
    for (const body of ['not json', { email: 'x', password: 'p', turnstileToken: 't' }, { email: 'a@b.com', turnstileToken: 't' }]) {
      const res = await handleRequest(post('/api/auth/login', body), baseEnv, fetchImpl);
      assert.equal(res.status, 400);
    }
    assert.equal(calls.length, 0);
  });
});

describe('auth gate: signup', () => {
  it('verifies Turnstile then calls Supabase signup', async () => {
    const { calls, fetchImpl } = makeFetch({ turnstile: goodTs, gotrue: { status: 200, body: { id: 'u1', email: 'a@b.com' } } });
    const res = await handleRequest(post('/api/auth/signup', creds), baseEnv, fetchImpl);
    assert.equal(res.status, 200);
    assert.equal(calls[1].url, 'https://proj.supabase.co/auth/v1/signup');
  });

  it('blocks signup without a valid token and maps weak password', async () => {
    let r = makeFetch({ turnstile: { success: false } });
    let res = await handleRequest(post('/api/auth/signup', creds), baseEnv, r.fetchImpl);
    assert.equal(res.status, 403);
    assert.equal(r.calls.length, 1);
    r = makeFetch({ turnstile: goodTs, gotrue: { status: 422, body: { error_code: 'weak_password' } } });
    res = await handleRequest(post('/api/auth/signup', creds), baseEnv, r.fetchImpl);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error, AUTH_ERRORS.weakPassword);
  });
});
