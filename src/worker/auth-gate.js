'use strict';

/**
 * بوابة الحسابات: التحقق من Cloudflare Turnstile في الخادم قبل تسجيل الدخول وإنشاء الحساب.
 *
 *   POST /api/auth/login   { email, password, turnstileToken }
 *   POST /api/auth/signup  { email, password, turnstileToken }
 *
 * الرمز يُتحقق منه عبر siteverify (مرة واحدة)، ثم يُمرَّر الطلب إلى Supabase Auth من الخادم.
 * لا يُرسل أي رمز للتحقق إلى Supabase، فلا يجوز تفعيل captcha في إعدادات Supabase Auth
 * مع هذه البوابة (الرمز يُستهلك عند أول تحقق).
 * مفتاح Supabase المنشور (publishable) عام بطبيعته؛ يُقرأ من SUPABASE_PUBLISHABLE_KEY أو من
 * رأس apikey القادم من المتصفح، ويُرسل فقط إلى SUPABASE_URL المضبوط في العامل.
 */

export const AUTH_TURNSTILE_ACTION = 'auth';

const MAX_BODY_BYTES = 8 * 1024;
const GOTRUE_TIMEOUT_MS = 12000;

export const AUTH_ERRORS = Object.freeze({
  badRequest: 'اكتب البريد الإلكتروني وكلمة المرور بصيغة صحيحة.',
  turnstileFailed: 'فشل التحقق الأمني. أعد المحاولة.',
  turnstileMissing: 'أكمل التحقق الأمني أولًا.',
  turnstileUnavailable: 'تعذر التحقق الأمني الآن. حاول لاحقًا.',
  badCredentials: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
  emailNotConfirmed: 'لم يتم تأكيد البريد بعد. افتح رسالة التأكيد في بريدك ثم سجّل الدخول.',
  weakPassword: 'كلمة المرور ضعيفة. استخدم 8 أحرف على الأقل.',
  invalidEmail: 'البريد الإلكتروني غير صالح.',
  rateLimited: 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.',
  signupClosed: 'إنشاء الحسابات متوقف الآن.',
  upstream: 'تعذر الاتصال بخدمة الحسابات. حاول لاحقًا.',
  notConfigured: 'خدمة الحسابات غير مهيأة.',
  origin: 'طلب غير مسموح من هذا الموقع.',
  generic: 'تعذر إكمال الطلب. حاول مرة أخرى.'
});

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function supabaseOrigin(env) {
  const raw = String((env && env.SUPABASE_URL) || '').replace(/[\uFEFF\u200B\s]/g, '').replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  try {
    const o = new URL(origin);
    const r = new URL(request.url);
    if (o.protocol !== 'https:' && o.hostname !== 'localhost') return null;
    return o.host.toLowerCase() === r.host.toLowerCase() ? o.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function verifyAuthTurnstile(token, request, env, fetchImpl, expectedHostname) {
  if (!env || !env.TURNSTILE_SECRET_KEY) return { ok: false, unavailable: true };
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) return { ok: false, missing: true };
  const form = new URLSearchParams();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.set('remoteip', ip.trim());
  try {
    const result = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(10000)
    });
    if (!result.ok) return { ok: false, unavailable: true };
    const payload = JSON.parse(await result.text());
    const hostname = typeof payload.hostname === 'string' ? payload.hostname.toLowerCase() : '';
    return {
      ok: payload.success === true && payload.action === AUTH_TURNSTILE_ACTION && hostname === expectedHostname,
      unavailable: false
    };
  } catch {
    return { ok: false, unavailable: true };
  }
}

function mapGoTrueError(status, payload, kind) {
  const code = String((payload && (payload.error_code || payload.code)) || '').toLowerCase();
  if (code === 'invalid_credentials') return [401, AUTH_ERRORS.badCredentials];
  if (code === 'email_not_confirmed') return [403, AUTH_ERRORS.emailNotConfirmed];
  if (code === 'weak_password') return [422, AUTH_ERRORS.weakPassword];
  if (code === 'email_address_invalid' || code === 'validation_failed') return [422, AUTH_ERRORS.invalidEmail];
  if (code === 'signup_disabled') return [403, AUTH_ERRORS.signupClosed];
  if (status === 429 || code.includes('rate_limit')) return [429, AUTH_ERRORS.rateLimited];
  if (status >= 500) return [502, AUTH_ERRORS.upstream];
  return [status >= 400 && status < 500 ? 400 : 502, kind === 'login' ? AUTH_ERRORS.badCredentials : AUTH_ERRORS.generic];
}

export async function authGateRoute(request, env, fetchImpl) {
  let url;
  try { url = new URL(request.url); } catch { return null; }
  const kind = url.pathname === '/api/auth/login' ? 'login' : url.pathname === '/api/auth/signup' ? 'signup' : null;
  if (!kind) return null;
  if (request.method !== 'POST') return json(405, { error: AUTH_ERRORS.generic });

  const hostname = sameOrigin(request);
  if (!hostname) return json(403, { error: AUTH_ERRORS.origin });

  const origin = supabaseOrigin(env);
  const apikey = String((env && env.SUPABASE_PUBLISHABLE_KEY) || request.headers.get('apikey') || '').trim();
  if (!origin || !apikey || apikey.length > 400) return json(503, { error: AUTH_ERRORS.notConfigured });

  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) throw new Error('large');
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: AUTH_ERRORS.badRequest });
  }
  const email = body && typeof body.email === 'string' ? body.email.trim() : '';
  const password = body && typeof body.password === 'string' ? body.password : '';
  if (!email || email.length > 254 || !email.includes('@') || !password || password.length > 200) {
    return json(400, { error: AUTH_ERRORS.badRequest });
  }

  // Verify first: nothing reaches Supabase without a valid, single-use Turnstile token.
  const check = await verifyAuthTurnstile(body.turnstileToken, request, env, fetchImpl, hostname);
  if (!check.ok) {
    if (check.unavailable) return json(503, { error: AUTH_ERRORS.turnstileUnavailable });
    if (check.missing) return json(403, { error: AUTH_ERRORS.turnstileMissing });
    return json(403, { error: AUTH_ERRORS.turnstileFailed });
  }

  const target = kind === 'login'
    ? origin + '/auth/v1/token?grant_type=password'
    : origin + '/auth/v1/signup';
  const payload = { email, password };
  if (kind === 'signup') payload.data = {};
  let upstream;
  try {
    upstream = await fetchImpl(target, {
      method: 'POST',
      headers: { apikey, 'Content-Type': 'application/json', 'Accept-Charset': 'utf-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(GOTRUE_TIMEOUT_MS)
    });
  } catch {
    return json(502, { error: AUTH_ERRORS.upstream });
  }
  let data = null;
  try { data = JSON.parse(await upstream.text()); } catch { data = null; }
  if (!upstream.ok) {
    const [status, error] = mapGoTrueError(upstream.status, data, kind);
    return json(status, { error });
  }
  // Same shape Supabase returns: a session for login, a user (and maybe a session) for signup.
  return json(200, data || {});
}
