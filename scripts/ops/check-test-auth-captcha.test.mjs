import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNativeCaptcha, isCaptchaRejection, TEST_PROJECT } from './check-test-auth-captcha.mjs';

test('accepts only explicit CAPTCHA errors, not invalid credentials', () => {
  assert.equal(isCaptchaRejection({ error_code: 'captcha_failed' }), true);
  assert.equal(isCaptchaRejection({ msg: 'captcha verification process failed' }), true);
  assert.equal(isCaptchaRejection({ error_code: 'invalid_credentials' }), false);
  assert.equal(isCaptchaRejection({ error_code: 'unexpected_failure' }), false);
});

test('refuses to probe production and refuses missing/non-publishable keys', async () => {
  await assert.rejects(checkNativeCaptcha({ key: 'sb_publishable_a', url: 'https://uzepglfimareggswjzlf.supabase.co' }), /Refusing/);
  await assert.rejects(checkNativeCaptcha({ key: 'secret_key' }), /public key/);
});

test('probes only haress-test with absent and invalid tokens', async () => {
  const seen = [];
  const results = await checkNativeCaptcha({
    key: ['sb', 'publishable', 'test123'].join('_'),
    fetchImpl: async (url, opts) => {
      seen.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
      return { ok: false, status: 400, json: async () => ({ error_code: 'captcha_failed' }) };
    },
  });
  assert.equal(results.length, 2);
  assert.equal(results.every(item => item.captchaRejected), true);
  assert.equal(seen.every(item => item.url.startsWith('https://' + TEST_PROJECT + '.supabase.co/')), true);
  assert.equal(seen[0].body.gotrue_meta_security, undefined);
  assert.equal(seen[1].body.gotrue_meta_security.captcha_token, 'not-a-real-turnstile-token');
  assert.equal(seen[0].headers.apikey, ['sb', 'publishable', 'test123'].join('_'));
});

test('invalid credentials are not mistaken for CAPTCHA enforcement', async () => {
  const results = await checkNativeCaptcha({
    key: ['sb', 'publishable', 'test123'].join('_'),
    fetchImpl: async () => ({
      ok: false, status: 400, json: async () => ({ error_code: 'invalid_credentials' }),
    }),
  });
  assert.equal(results.every(item => !item.captchaRejected), true);
});
