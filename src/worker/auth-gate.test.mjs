import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authGateRoute } from './auth-gate.js';
import { AUTH_ERRORS } from './auth-gate.js';

const SITE = 'https://horrass96.com';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const env = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  TURNSTILE_SECRET_KEY: 'turnstile-secret'
};
const creds = { email: 'a@b.com', password: 'longenough1', turnstileToken: 'single-use-captcha-token' };

function post(path, body, headers = {}) {
  return new Request(SITE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

function mockAuth({
  status = 200,
  body = { access_token: 'access', refresh_token: 'refresh', user: { id: '1' } },
  turnstile = { success: true, action: 'auth', hostname: 'horrass96.com' },
  turnstileStatus = 200,
  turnstileThrows = false
} = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    if (target === SITEVERIFY) {
      calls.push({ kind: 'siteverify', url: target, init, form: new URLSearchParams(String(init.body)) });
      if (turnstileThrows) throw new Error('network');
      return new Response(JSON.stringify(turnstile), { status: turnstileStatus });
    }
    calls.push({ kind: 'supabase', url: target, init, payload: JSON.parse(init.body) });
    return new Response(JSON.stringify(body), { status });
  };
  const authCalls = () => calls.filter((call) => call.kind === 'supabase');
  return { fetchImpl, calls, authCalls };
}

describe('Auth compatibility gateway: real Turnstile verification before Supabase', () => {
  it('verifies the token with Siteverify and then sends it to Supabase Auth', async () => {
    const fake = mockAuth();
    const response = await authGateRoute(post('/api/auth/login', creds), env, fake.fetchImpl);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).access_token, 'access');
    assert.equal(fake.calls.length, 2);
    assert.equal(fake.calls[0].kind, 'siteverify');
    assert.equal(fake.calls[0].form.get('secret'), env.TURNSTILE_SECRET_KEY);
    assert.equal(fake.calls[0].form.get('response'), creds.turnstileToken);
    assert.equal(fake.authCalls()[0].url, 'https://proj.supabase.co/auth/v1/token?grant_type=password');
    assert.deepEqual(fake.authCalls()[0].payload.gotrue_meta_security, { captcha_token: creds.turnstileToken });
    assert.equal(fake.authCalls()[0].init.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY);
  });

  it('rejects a wrong Turnstile token and never reaches Supabase', async () => {
    const rejected = [
      { success: false, action: 'auth', hostname: 'horrass96.com' },
      { success: true, action: 'submit_question', hostname: 'horrass96.com' },
      { success: true, action: 'auth', hostname: 'other.example' }
    ];
    for (const turnstile of rejected) {
      const fake = mockAuth({ turnstile });
      const response = await authGateRoute(post('/api/auth/login', creds), env, fake.fetchImpl);
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error, AUTH_ERRORS.turnstileFailed);
      assert.equal(fake.authCalls().length, 0);
    }
  });

  it('fails closed when verification itself cannot be completed', async () => {
    const outages = [
      mockAuth({ turnstileThrows: true }),
      mockAuth({ turnstileStatus: 500 })
    ];
    for (const fake of outages) {
      const response = await authGateRoute(post('/api/auth/login', creds), env, fake.fetchImpl);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, AUTH_ERRORS.turnstileUnavailable);
      assert.equal(fake.authCalls().length, 0);
    }
    const noSecret = mockAuth();
    const response = await authGateRoute(post('/api/auth/login', creds), { ...env, TURNSTILE_SECRET_KEY: '' }, noSecret.fetchImpl);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, AUTH_ERRORS.turnstileUnavailable);
    assert.equal(noSecret.calls.length, 0);
  });

  it('refuses an absent or malformed token before any network call', async () => {
    const fake = mockAuth();
    for (const token of ['', undefined, 'x'.repeat(2049)]) {
      const response = await authGateRoute(post('/api/auth/login', { ...creds, turnstileToken: token }), env, fake.fetchImpl);
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error, AUTH_ERRORS.turnstileMissing);
    }
    assert.equal(fake.calls.length, 0);
  });

  it('surfaces Supabase refusal of an invalid CAPTCHA without issuing a session', async () => {
    const fake = mockAuth({ status: 400, body: { error_code: 'captcha_failed', msg: 'Captcha verification failed' } });
    const response = await authGateRoute(post('/api/auth/login', creds), env, fake.fetchImpl);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, AUTH_ERRORS.turnstileFailed);
  });

  it('maps bad credentials and unconfirmed email safely', async () => {
    for (const [code, expected] of [['invalid_credentials', AUTH_ERRORS.badCredentials], ['email_not_confirmed', AUTH_ERRORS.emailNotConfirmed]]) {
      const fake = mockAuth({ status: 400, body: { error_code: code } });
      const response = await authGateRoute(post('/api/auth/login', creds), env, fake.fetchImpl);
      assert.equal((await response.json()).error, expected);
    }
  });

  it('rejects cross-origin requests, non-POST and malformed bodies', async () => {
    const fake = mockAuth();
    assert.equal((await authGateRoute(post('/api/auth/login', creds, { Origin: 'https://evil.example' }), env, fake.fetchImpl)).status, 403);
    assert.equal((await authGateRoute(new Request(SITE + '/api/auth/login'), env, fake.fetchImpl)).status, 405);
    for (const body of ['not json', { email: 'x', password: 'p', turnstileToken: 't' }, { email: 'a@b.com', turnstileToken: 't' }]) {
      assert.equal((await authGateRoute(post('/api/auth/login', body), env, fake.fetchImpl)).status, 400);
    }
    assert.equal(fake.calls.length, 0);
  });

  it('requires Supabase origin and public key, never a service-role secret', async () => {
    const fake = mockAuth();
    const response = await authGateRoute(post('/api/auth/login', creds), { SUPABASE_URL: env.SUPABASE_URL }, fake.fetchImpl);
    assert.equal(response.status, 503);
    assert.equal(fake.calls.length, 0);
  });

  it('verifies signup CAPTCHA for Supabase and translates weak password', async () => {
    let fake = mockAuth({ body: { id: 'user1', email: 'a@b.com' } });
    let response = await authGateRoute(post('/api/auth/signup', creds), env, fake.fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(fake.calls[0].kind, 'siteverify');
    assert.equal(fake.authCalls().length, 1);
    assert.equal(fake.authCalls()[0].url, 'https://proj.supabase.co/auth/v1/signup');
    assert.deepEqual(fake.authCalls()[0].payload.gotrue_meta_security, { captcha_token: creds.turnstileToken });
    fake = mockAuth({ status: 422, body: { error_code: 'weak_password' } });
    response = await authGateRoute(post('/api/auth/signup', creds), env, fake.fetchImpl);
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error, AUTH_ERRORS.weakPassword);
  });
});
