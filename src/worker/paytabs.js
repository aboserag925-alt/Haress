// PayTabs hosted-payment design, DISABLED by default. Nothing here calls PayTabs.
// Secrets are read by NAME only from the worker env: PAYTABS_PROFILE_ID, PAYTABS_SERVER_KEY, PAYTABS_REGION.
// Docs used: signature = HMAC-SHA256 of the raw callback body with the profile server key, sent in the
// "Signature" header (https://support.paytabs.com/en/support/solutions/articles/60000718961).
const REGION_HOSTS = { egypt: 'https://secure-egypt.paytabs.com' }; // add other regions only after checking PayTabs' endpoint list
// Server-side plan table. Prices are NOT approved by the sheikh, so they stay null and checkout refuses to start.
export const PLANS = { basic: { amount: null, currency: 'EGP' }, standard: { amount: null, currency: 'EGP' }, plus: { amount: null, currency: 'EGP' } };

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

export function paytabsConfigured(env) {
  return !!(env && env.PAYTABS_ENABLED === 'true' && env.PAYTABS_PROFILE_ID && env.PAYTABS_SERVER_KEY && REGION_HOSTS[String(env.PAYTABS_REGION || '').toLowerCase()]);
}

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function hmacSha256Hex(key, message) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(message)));
}
export function safeEqualHex(a, b) {
  const x = String(a || '').toLowerCase(), y = String(b || '').toLowerCase();
  if (x.length !== y.length || !x.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
export async function verifyCallbackSignature(rawBody, signature, serverKey) {
  if (!serverKey || !signature) return false;
  return safeEqualHex(await hmacSha256Hex(serverKey, rawBody), signature);
}

// Amount and currency always come from PLANS on the server, never from the browser.
export function buildPaymentRequest(env, plan, cartId, origin) {
  const p = PLANS[plan];
  if (!p || typeof p.amount !== 'number' || !(p.amount > 0)) return null;
  return {
    profile_id: Number(env.PAYTABS_PROFILE_ID), tran_type: 'sale', tran_class: 'ecom',
    cart_id: cartId, cart_currency: p.currency, cart_amount: p.amount,
    cart_description: 'Subscription ' + plan,
    callback: origin + '/api/pay/paytabs/webhook', return: origin + '/v3/?pay=return'
  };
}

export async function paytabsRoute(request, env, fetchImpl) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/pay/paytabs/')) return null;
  if (request.method !== 'POST') return reply(405, { error: 'method' });
  if (!paytabsConfigured(env)) return reply(503, { error: 'payments_disabled' });
  if (url.pathname === '/api/pay/paytabs/webhook') {
    const raw = await request.text();
    if (raw.length > 100000) return reply(413, { error: 'too_large' });
    if (!(await verifyCallbackSignature(raw, request.headers.get('Signature'), env.PAYTABS_SERVER_KEY))) return reply(401, { error: 'bad_signature' });
    let data; try { data = JSON.parse(raw); } catch { return reply(400, { error: 'bad_json' }); }
    const paid = !!(data && data.payment_result && data.payment_result.response_status === 'A');
    // Plan linkage is design only (docs/paytabs-design.md): no database write happens here yet.
    return reply(200, { received: true, paid });
  }
  if (url.pathname === '/api/pay/paytabs/checkout') {
    let body; try { body = await request.json(); } catch { return reply(400, { error: 'bad_json' }); }
    const payload = buildPaymentRequest(env, String(body && body.plan || ''), 'cart_' + crypto.randomUUID(), url.origin);
    if (!payload) return reply(409, { error: 'plan_unavailable' });
    const res = await fetchImpl(REGION_HOSTS[String(env.PAYTABS_REGION).toLowerCase()] + '/payment/request', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: env.PAYTABS_SERVER_KEY },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return reply(502, { error: 'gateway' });
    const out = await res.json();
    return reply(200, { redirect_url: typeof out.redirect_url === 'string' && out.redirect_url.startsWith('https://') ? out.redirect_url : '' });
  }
  return reply(404, { error: 'not_found' });
}
