'use strict';

import { jsonResponse, readJsonBody, supabaseAccess } from './admin-api.js';

/**
 * Username sign-in for the admin pages.
 *
 * A supervisor types a short username instead of an email address. The Worker resolves the
 * username to an account in the AdminDirectory Durable Object, signs in to Supabase Auth on the
 * server, and hands the browser a session. The email address never leaves the Worker: the old
 * /api/admin/lookup answered any anonymous caller with the supervisor's email, which is exactly
 * the value an attacker wants for phishing and for password-spraying.
 *
 * Unknown username, wrong password, and a correct password for an account that is not a supervisor
 * all answer the same 401 with the same message. Only accounts listed in public.admin_users get a
 * session. Answering 403 "not registered as a supervisor" after a correct password would confirm
 * to whoever is spraying stolen passwords that the password works on a member account, so the
 * answer must not change once the password check passes.
 *
 * Rate limit: ten attempts per address per ten minutes, counted in the ADMIN_LOGIN_LIMITER Durable
 * Object so the window holds across isolates (a Map in isolate memory let a spray spread over many
 * isolates take ten attempts per isolate). The in-memory counter is only a fallback for a
 * deployment that has no binding, such as `npm start` and the unit tests. When the admin form has
 * solved the Turnstile challenge, the token is passed to Supabase Auth with the password grant, so
 * Supabase's CAPTCHA protection still applies to this path.
 */

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,23}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BODY_LIMIT = 4096;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_ATTEMPTS = 10;

const BAD_CREDENTIALS = 'اسم المستخدم أو كلمة المرور غير صحيحة.';
const TOO_MANY = 'محاولات دخول كثيرة. انتظر عشر دقائق ثم حاول مرة أخرى.';
const UNAVAILABLE = 'تسجيل الدخول غير متاح الآن. حاول بعد قليل.';
const METHOD_NOT_SUPPORTED = 'طريقة الطلب غير مدعومة.';

const attempts = new Map();

/** Test seam: the fallback limiter is module state, so tests start from a clean window. */
export function resetLoginRateLimit() {
  attempts.clear();
}

function clientAddress(request) {
  const forwarded = request.headers.get('cf-connecting-ip');
  return (forwarded && forwarded.trim()) || 'unknown';
}

/**
 * Fallback counter for a deployment without the ADMIN_LOGIN_LIMITER binding (local `npm start` and
 * the unit tests). It lives in the isolate's memory, so it is never the only limiter in production.
 */
function withinLocalRateLimit(address, now) {
  if (attempts.size > 10000) {
    for (const [key, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(key);
    }
  }
  let entry = attempts.get(address);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
    attempts.set(address, entry);
  }
  if (entry.count >= RATE_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

/**
 * Asks the shared counter that every isolate sees. Throws when the object cannot answer, so the
 * route fails closed instead of letting the attempt through.
 */
async function withinRateLimit(address, now, env) {
  const namespace = env && env.ADMIN_LOGIN_LIMITER;
  if (!namespace || typeof namespace.idFromName !== 'function') return withinLocalRateLimit(address, now);
  const stub = namespace.get(namespace.idFromName('admin-login'));
  const answer = await stub.fetch('https://admin-login-limiter/consume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address })
  });
  if (!answer.ok) throw new Error('limiter-unavailable');
  const result = await answer.json().catch(() => null);
  if (!result || typeof result.allowed !== 'boolean') throw new Error('limiter-unavailable');
  return result.allowed;
}

async function resolveEmail(identifier, directory, fetchImpl) {
  if (identifier.includes('@')) return EMAIL.test(identifier) ? identifier : '';
  if (!USERNAME.test(identifier)) return '';
  const stub = directory.get(directory.idFromName('admin'));
  const answer = await stub.fetch('https://admin-directory/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: identifier })
  });
  const found = await answer.json().catch(() => ({}));
  const email = String((found && found.email) || '').trim().toLowerCase();
  return EMAIL.test(email) ? email : '';
}

async function passwordGrant(access, email, password, captchaToken, fetchImpl) {
  const response = await fetchImpl(access.origin + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: access.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(captchaToken ? { email, password, gotrue_meta_security: { captcha_token: captchaToken } } : { email, password }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return null;
  const session = await response.json();
  if (!session || !session.access_token || !session.refresh_token) return null;
  return session;
}

export async function adminLoginRoute(request, env, fetchImpl) {
  if (new URL(request.url).pathname !== '/api/admin/login') return null;
  if (request.method !== 'POST') return jsonResponse(405, { error: METHOD_NOT_SUPPORTED }, { Allow: 'POST' });

  const access = supabaseAccess(env, fetchImpl);
  const directory = env && env.ADMIN_DIRECTORY;
  if (!access || !directory) return jsonResponse(503, { error: UNAVAILABLE });

  let allowed = true;
  try {
    allowed = await withinRateLimit(clientAddress(request), Date.now(), env);
  } catch {
    return jsonResponse(503, { error: UNAVAILABLE });
  }
  if (!allowed) {
    return jsonResponse(429, { error: TOO_MANY }, { 'Retry-After': String(RATE_WINDOW_MS / 1000) });
  }

  let body = null;
  try {
    body = await readJsonBody(request, BODY_LIMIT, 'حجم الطلب كبير.');
  } catch (error) {
    return jsonResponse((error && error.statusCode) || 400, { error: BAD_CREDENTIALS });
  }

  const identifier = String((body && body.username) || '').trim().toLowerCase();
  const password = String((body && body.password) || '');
  const captchaToken = String((body && body.turnstileToken) || '').slice(0, 4096);
  if (!identifier || !password || password.length > 200) return jsonResponse(401, { error: BAD_CREDENTIALS });

  let email = '';
  try {
    email = await resolveEmail(identifier, directory, fetchImpl);
  } catch {
    return jsonResponse(503, { error: UNAVAILABLE });
  }
  if (!email) return jsonResponse(401, { error: BAD_CREDENTIALS });

  let session = null;
  try {
    session = await passwordGrant(access, email, password, captchaToken, fetchImpl);
  } catch {
    return jsonResponse(503, { error: UNAVAILABLE });
  }
  if (!session) return jsonResponse(401, { error: BAD_CREDENTIALS });

  const userId = String((session.user && session.user.id) || '');
  if (!userId) return jsonResponse(401, { error: BAD_CREDENTIALS });

  let admins = [];
  try {
    admins = await access.service('/rest/v1/admin_users?select=user_id&user_id=eq.' + encodeURIComponent(userId) + '&limit=1');
  } catch {
    return jsonResponse(503, { error: UNAVAILABLE });
  }
  // A real account that is not a supervisor gets the same 401 as a wrong password: a different
  // answer here would tell a password sprayer that the password it just tried is valid.
  if (!Array.isArray(admins) || !admins.length) return jsonResponse(401, { error: BAD_CREDENTIALS });

  // Only the session goes back: no email, no account metadata.
  return jsonResponse(200, {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: Number(session.expires_in) || 3600,
    user: { id: userId }
  });
}
