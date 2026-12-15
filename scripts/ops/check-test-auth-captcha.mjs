import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const TEST_PROJECT = 'bevyztwoijjzfngutnys';
const EXPECTED_URL = `https://${TEST_PROJECT}.supabase.co`;

export function isCaptchaRejection(body) {
  const code = String(body?.error_code || body?.code || '').toLowerCase();
  const message = String(body?.msg || body?.message || body?.error_description || '').toLowerCase();
  return code.includes('captcha') || message.includes('captcha');
}

export async function checkNativeCaptcha({ key, url = EXPECTED_URL, fetchImpl = fetch }) {
  if (url !== EXPECTED_URL) throw new Error('Refusing to probe any project other than haress-test.');
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key || '')) {
    throw new Error('Set HARESS_TEST_SUPABASE_PUBLISHABLE_KEY to the test project public key, not a secret.');
  }
  const email = `captcha-check-${randomUUID()}@example.invalid`;
  const endpoint = `${url}/auth/v1/token?grant_type=password`;
  const results = [];
  for (const [name, captchaToken] of [['missing', null], ['invalid', 'not-a-real-turnstile-token']]) {
    const body = { email, password: 'NotARealPassword123!' };
    if (captchaToken) body.gotrue_meta_security = { captcha_token: captchaToken };
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json().catch(() => ({}));
    const captchaRejected = !response.ok && isCaptchaRejection(result);
    results.push({ case: name, status: response.status, errorCode: String(result.error_code || result.code || 'unknown'), captchaRejected });
  }
  return results;
}

async function main() {
  const result = await checkNativeCaptcha({ key: process.env.HARESS_TEST_SUPABASE_PUBLISHABLE_KEY });
  for (const item of result) {
    console.log(`${item.case}: HTTP ${item.status}; code=${item.errorCode}; CAPTCHA rejection=${item.captchaRejected}`);
  }
  if (result.some(item => !item.captchaRejected)) {
    console.error('NOT VERIFIED: Supabase did not explicitly reject every bypass attempt for CAPTCHA.');
    process.exitCode = 1;
    return;
  }
  console.log('Both unauthenticated bypass attempts were rejected for CAPTCHA.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
