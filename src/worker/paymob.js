'use strict';

/**
 * Paymob card payments for the subscription. Off by default: nothing here calls Paymob, and no
 * price is charged, until the owner sets the account keys AND the EGP amount below.
 *
 * Routes (all under /api/pay/paymob/):
 *   GET  /plans     الخطط المتاحة والسعر والعملة كما يراها الموقع — للجميع
 *   POST /checkout  بدء الدفع لخطة واحدة — للعضو المسجّل، والمبلغ من الخادم وحده
 *   POST /webhook   رد Paymob المُوقَّع (server to server) — المصدر الوحيد الموثوق للدفع
 *   GET  /status    حالة طلب صاحبه — لصفحة النتيجة بعد العودة من Paymob
 *
 * Flow (Paymob "Accept" API, card integration):
 *   1. checkout: the plan, amount and currency come from this file, never from the browser.
 *      A pending row is written to subscription_orders with a merchant_order_id, then Paymob is
 *      asked for an auth token, an order and a payment key, and the browser is sent to the
 *      iframe URL. Card data is entered at Paymob and never reaches the site.
 *   2. webhook: the HMAC-SHA512 of the transaction object is checked against the HMAC secret.
 *      The order is found by merchant_order_id, amount and currency are compared, a unique event
 *      row makes a repeated callback a no-op, and the order moves pending -> paid in one
 *      conditional update. Only the request that wins that update extends the subscription, so a
 *      duplicate callback or two callbacks racing cannot activate twice.
 *   3. status: the result page asks here with the payer's session. The browser return from
 *      Paymob is never trusted on its own.
 *
 * Docs used (checked Dec 7, 2026):
 *   callbacks  https://developers.paymob.com/paymob-docs/developers/webhook-callbacks-and-hmac/callbacks/transaction-callbacks
 *   HMAC       https://developers.paymob.com/paymob-docs/developers/webhook-callbacks-and-hmac/hmac/hmac-transaction-callback
 *
 * Money: the site sells in USD ($5/month, $50/year) by Mohamed's decision, and the Paymob
 * account settles in EGP. The charge currency and amount therefore live in PAYMOB_PLANS here,
 * default EGP, with the amount left null until Paymob confirms what an EGP charge of a USD price
 * looks like. While an amount is null the checkout refuses to start and the site keeps its
 * manual path. The displayed prices are not read from, or changed by, this file.
 */

import { jsonResponse, readJsonBody, supabaseAccess } from './admin-api.js';
import { subscriptionActive } from './members.js';

export const PAYMOB_BASE = 'https://accept.paymob.com';
export const PAYMOB_CURRENCY_DEFAULT = 'EGP';

/**
 * The one place the money is set.
 *
 * amount is in major units (pounds, not piastres) and is multiplied by 100 for Paymob.
 * currency is the currency the account is charged in. Both can also be overridden per
 * deployment with PAYMOB_AMOUNT_MONTHLY, PAYMOB_AMOUNT_YEARLY and PAYMOB_CURRENCY, which is
 * what the test project uses so a test charge never looks like the live one.
 */
export const PAYMOB_PLANS = Object.freeze({
  monthly: Object.freeze({ id: 'monthly', label: 'شهري', amount: null, currency: PAYMOB_CURRENCY_DEFAULT, days: 30 }),
  yearly: Object.freeze({ id: 'yearly', label: 'سنوي', amount: null, currency: PAYMOB_CURRENCY_DEFAULT, days: 365 })
});

export const PAYMOB_ERRORS = Object.freeze({
  method: 'طريقة الطلب غير مدعومة.',
  disabled: 'الدفع الإلكتروني غير مفعّل بعد.',
  pricing: 'سعر الاشتراك بالدفع الإلكتروني لم يُعتمد بعد.',
  notConfigured: 'خدمة الحسابات غير مهيأة الآن.',
  signedOut: 'سجّل الدخول أولًا ثم أعد المحاولة.',
  badRequest: 'البيانات المرسلة غير صالحة.',
  plan: 'الخطة المطلوبة غير معروفة.',
  gateway: 'تعذر بدء الدفع الآن. حاول بعد قليل أو اطلب الاشتراك على تيليجرام.',
  badSignature: 'التوقيع غير صحيح.',
  upstream: 'تعذر قراءة الطلب الآن. حاول بعد قليل.',
  notFound: 'المسار غير موجود.',
  orderMissing: 'لا يوجد طلب بهذا المرجع.'
});

const CURRENCY = /^[A-Z]{3}$/;
const JSON_HEADERS = { 'Cache-Control': 'no-store', 'Vary': 'Authorization' };
const MAX_WEBHOOK_BYTES = 200000;
const PAYMOB_TIMEOUT_MS = 12000;

function secret(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** The plan table for this deployment: the constants above, with any per-deployment override. */
export function paymobPlans(env) {
  const currency = (secret(env && env.PAYMOB_CURRENCY) || PAYMOB_CURRENCY_DEFAULT).toUpperCase();
  function amount(name, key) {
    const override = env && env[key] !== undefined && env[key] !== '' ? Number(env[key]) : null;
    const raw = Number.isFinite(override) && override > 0 ? override : PAYMOB_PLANS[name].amount;
    if (!Number.isFinite(raw) || !(raw > 0)) return null;
    return Math.round(raw * 100) / 100;
  }
  const plans = {};
  for (const name of Object.keys(PAYMOB_PLANS)) {
    plans[name] = {
      id: PAYMOB_PLANS[name].id,
      label: PAYMOB_PLANS[name].label,
      days: PAYMOB_PLANS[name].days,
      amount: amount(name, name === 'monthly' ? 'PAYMOB_AMOUNT_MONTHLY' : 'PAYMOB_AMOUNT_YEARLY'),
      currency
    };
  }
  return plans;
}

/** A charge can be started only when every plan has a positive amount and a real currency. */
export function pricingReady(plans) {
  const list = Object.values(plans || {});
  if (!list.length) return false;
  return list.every((plan) => typeof plan.amount === 'number' && plan.amount > 0 && CURRENCY.test(plan.currency));
}

/** Major units to Paymob's integer cents, without float drift. */
export function toCents(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || !(value > 0)) return null;
  return Math.round(value * 100);
}

/**
 * The Paymob configuration for this request. `configured` is the single flag every route checks;
 * `enabled` and `pricingReady` are kept apart so /plans can say which one is missing.
 */
export function paymobConfig(env) {
  const plans = paymobPlans(env);
  const config = {
    enabled: !!env && env.PAYMOB_ENABLED === 'true',
    apiKey: secret(env && env.PAYMOB_API_KEY),
    hmacSecret: secret(env && env.PAYMOB_HMAC_SECRET),
    integrationId: secret(env && env.PAYMOB_INTEGRATION_ID_CARD),
    iframeId: secret(env && env.PAYMOB_IFRAME_ID),
    plans,
    pricingReady: pricingReady(plans)
  };
  config.configured = !!(config.enabled && config.apiKey && config.hmacSecret &&
    config.integrationId && config.iframeId && config.pricingReady);
  return config;
}

const toHex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hmacSha512Hex(key, message) {
  const imported = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', imported, new TextEncoder().encode(message)));
}

/** Constant-time comparison of two hex digests. */
export function safeEqualHex(a, b) {
  const x = String(a || '').toLowerCase();
  const y = String(b || '').toLowerCase();
  if (!x.length || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/**
 * The string Paymob signs, in the order its docs require (transaction processed callback):
 * amount_cents, created_at, currency, error_occured, has_parent_transaction, obj.id,
 * integration_id, is_3d_secure, is_auth, is_capture, is_refunded, is_standalone_payment,
 * is_voided, order.id, owner, pending, source_data.pan, source_data.sub_type, source_data.type,
 * success. Values are used exactly as received; a missing value is the empty string.
 */
export function processedHmacString(obj) {
  const value = (item) => (item === null || item === undefined ? '' : String(item));
  const order = (obj && obj.order) || {};
  const source = (obj && obj.source_data) || {};
  return [
    value(obj && obj.amount_cents),
    value(obj && obj.created_at),
    value(obj && obj.currency),
    value(obj && obj.error_occured),
    value(obj && obj.has_parent_transaction),
    value(obj && obj.id),
    value(obj && obj.integration_id),
    value(obj && obj.is_3d_secure),
    value(obj && obj.is_auth),
    value(obj && obj.is_capture),
    value(obj && obj.is_refunded),
    value(obj && obj.is_standalone_payment),
    value(obj && obj.is_voided),
    value(order.id),
    value(obj && obj.owner),
    value(obj && obj.pending),
    value(source.pan),
    value(source.sub_type),
    value(source.type),
    value(obj && obj.success)
  ].join('');
}

export async function verifyProcessedSignature(obj, signature, hmacSecret) {
  if (!obj || !hmacSecret || !signature) return false;
  return safeEqualHex(await hmacSha512Hex(hmacSecret, processedHmacString(obj)), signature);
}

function bearerToken(request) {
  const match = (request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
  return match ? match[1] : null;
}

async function authenticate(request, access, fetchImpl) {
  const token = bearerToken(request);
  if (!token) return null;
  const response = await fetchImpl(access.origin + '/auth/v1/user', {
    headers: { apikey: access.anonKey, Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user && user.id ? user : null;
}

async function paymobPost(fetchImpl, path, body) {
  const response = await fetchImpl(PAYMOB_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PAYMOB_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error('paymob ' + path + ' failed: ' + response.status);
  return response.json();
}

function reference() {
  return 'hrs_' + crypto.randomUUID();
}

/** Public: what a browser may know about the plans, and why they cannot be bought yet. */
function plansRoute(request, config) {
  if (request.method !== 'GET') return jsonResponse(405, { error: PAYMOB_ERRORS.method }, { ...JSON_HEADERS, Allow: 'GET' });
  const plans = Object.values(config.plans).map((plan) => ({
    id: plan.id, label: plan.label, amount: plan.amount, currency: plan.currency, days: plan.days
  }));
  const reason = config.configured ? null : (config.pricingReady ? 'payments_disabled' : 'pricing_unconfirmed');
  return jsonResponse(200, {
    enabled: config.configured,
    currency: config.plans.monthly.currency,
    plans,
    reason
  }, { 'Cache-Control': 'public, max-age=60' });
}

async function checkoutRoute(request, env, config, fetchImpl) {
  if (request.method !== 'POST') return jsonResponse(405, { error: PAYMOB_ERRORS.method }, { ...JSON_HEADERS, Allow: 'POST' });
  if (!config.pricingReady) return jsonResponse(409, { error: PAYMOB_ERRORS.pricing, code: 'pricing_unconfirmed' }, JSON_HEADERS);
  if (!config.configured) return jsonResponse(503, { error: PAYMOB_ERRORS.disabled, code: 'payments_disabled' }, JSON_HEADERS);

  const access = supabaseAccess(env, fetchImpl);
  if (!access) return jsonResponse(503, { error: PAYMOB_ERRORS.notConfigured }, JSON_HEADERS);

  let user = null;
  try { user = await authenticate(request, access, fetchImpl); } catch { user = null; }
  if (!user) return jsonResponse(401, { error: PAYMOB_ERRORS.signedOut, code: 'signed_out' }, JSON_HEADERS);

  let body;
  try { body = await readJsonBody(request, 4096, 'حجم الطلب كبير.'); } catch { return jsonResponse(400, { error: PAYMOB_ERRORS.badRequest }); }

  const wanted = String((body && body.plan) || '').trim().toLowerCase();
  const plan = config.plans[wanted];
  if (!plan || !plan.amount) return jsonResponse(409, { error: PAYMOB_ERRORS.plan, code: 'unknown_plan' }, JSON_HEADERS);
  const amountCents = toCents(plan.amount);
  if (!amountCents) return jsonResponse(409, { error: PAYMOB_ERRORS.pricing, code: 'pricing_unconfirmed' }, JSON_HEADERS);

  const merchantOrderId = reference();
  let order = null;
  try {
    const rows = await access.service('/rest/v1/subscription_orders?select=*', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: user.id,
        plan: plan.id,
        amount: plan.amount,
        currency: plan.currency,
        status: 'pending',
        merchant_order_id: merchantOrderId
      })
    });
    order = Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch { order = null; }
  if (!order) return jsonResponse(502, { error: PAYMOB_ERRORS.upstream }, JSON_HEADERS);

  async function fail(reason) {
    try {
      await access.service('/rest/v1/subscription_orders?id=eq.' + encodeURIComponent(order.id), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'failed', failed_at: new Date().toISOString(), note: reason })
      });
    } catch { /* the row stays pending; the webhook is the only thing that can pay it */ }
  }

  try {
    const auth = await paymobPost(fetchImpl, '/api/auth/tokens', { api_key: config.apiKey });
    const authToken = auth && auth.token;
    if (!authToken) throw new Error('paymob auth token missing');

    const paymobOrder = await paymobPost(fetchImpl, '/api/ecommerce/orders', {
      auth_token: authToken,
      delivery_needed: false,
      amount_cents: amountCents,
      currency: plan.currency,
      merchant_order_id: merchantOrderId,
      items: [{ name: 'اشتراك ' + plan.label, amount_cents: amountCents, quantity: 1 }]
    });
    const paymobOrderId = paymobOrder && paymobOrder.id;
    if (!paymobOrderId) throw new Error('paymob order id missing');

    // Paymob wants a full billing block. The site asks for an email only, so the rest is the
    // documented placeholder, and nothing about a card is collected here.
    const paymentKey = await paymobPost(fetchImpl, '/api/acceptance/payment_keys', {
      auth_token: authToken,
      amount_cents: amountCents,
      expiration: 3600,
      order_id: paymobOrderId,
      currency: plan.currency,
      integration_id: Number(config.integrationId),
      billing_data: {
        first_name: 'NA', last_name: 'NA',
        email: user.email || 'NA',
        phone_number: 'NA', street: 'NA', building: 'NA', floor: 'NA', apartment: 'NA',
        city: 'NA', state: 'NA', country: 'EG', postal_code: 'NA', shipping_method: 'NA'
      }
    });
    const paymentToken = paymentKey && paymentKey.token;
    if (!paymentToken) throw new Error('paymob payment token missing');

    try {
      await access.service('/rest/v1/subscription_orders?id=eq.' + encodeURIComponent(order.id), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ paymob_order_id: String(paymobOrderId) })
      });
    } catch { /* the webhook also matches on merchant_order_id */ }

    const redirect = PAYMOB_BASE + '/api/acceptance/iframes/' + encodeURIComponent(config.iframeId) +
      '?payment_token=' + encodeURIComponent(paymentToken);
    return jsonResponse(200, { redirect_url: redirect, reference: merchantOrderId, plan: plan.id }, JSON_HEADERS);
  } catch (error) {
    await fail('gateway_error');
    return jsonResponse(502, { error: PAYMOB_ERRORS.gateway, code: 'gateway' }, JSON_HEADERS);
  }
}

/** One row per callback. An ignored insert returns no row, and that is how a repeat is detected. */
async function recordEvent(access, event) {
  try {
    const rows = await access.service('/rest/v1/subscription_payment_events?on_conflict=dedupe_key&select=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify(event)
    });
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    // If the log cannot be written the callback must not be treated as new, or a retry storm
    // could activate twice. The caller answers 200 and the order stays as it is.
    return false;
  }
}

async function findOrder(access, merchantOrderId, paymobOrderId) {
  if (merchantOrderId) {
    const rows = await access.service('/rest/v1/subscription_orders?select=*&merchant_order_id=eq.' +
      encodeURIComponent(merchantOrderId) + '&limit=1');
    if (Array.isArray(rows) && rows.length) return rows[0];
  }
  if (paymobOrderId) {
    const rows = await access.service('/rest/v1/subscription_orders?select=*&paymob_order_id=eq.' +
      encodeURIComponent(paymobOrderId) + '&limit=1');
    if (Array.isArray(rows) && rows.length) return rows[0];
  }
  return null;
}

/**
 * Extends the member's subscription by the paid period. The new period starts where the old one
 * ends when it is still running, so a member who renews early is not shortened.
 */
async function activateSubscription(access, order, now) {
  let existing = null;
  try {
    const rows = await access.service('/rest/v1/member_subscriptions?select=user_id,status,plan,started_at,current_period_end,source&user_id=eq.' +
      encodeURIComponent(order.user_id) + '&limit=1');
    existing = Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch { existing = null; }

  const days = (PAYMOB_PLANS[order.plan] && PAYMOB_PLANS[order.plan].days) || 30;
  const running = existing && subscriptionActive(existing, now) && existing.current_period_end
    ? Date.parse(existing.current_period_end)
    : NaN;
  const start = Number.isFinite(running) && running > now ? running : now;
  const end = start + days * 86400000;

  const rows = await access.service('/rest/v1/member_subscriptions?on_conflict=user_id&select=*', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      user_id: order.user_id,
      status: 'active',
      plan: order.plan,
      started_at: (existing && existing.started_at) || new Date(start).toISOString(),
      current_period_end: new Date(end).toISOString(),
      source: 'paymob',
      note: 'دفع إلكتروني، مرجع ' + order.merchant_order_id,
      updated_at: new Date(now).toISOString()
    })
  });
  return {
    period_start: new Date(start).toISOString(),
    period_end: new Date(end).toISOString(),
    row: Array.isArray(rows) && rows.length ? rows[0] : null
  };
}

async function markPaid(access, order, transactionId) {
  // The conditional update is the lock: only one request can move a pending order to paid, and
  // only that request goes on to extend the subscription.
  const rows = await access.service('/rest/v1/subscription_orders?id=eq.' + encodeURIComponent(order.id) +
    '&status=eq.pending&select=*', {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      status: 'paid',
      paymob_transaction_id: transactionId,
      paid_at: new Date().toISOString(),
      note: ''
    })
  });
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

async function patchOrderPeriod(access, orderId, period) {
  await access.service('/rest/v1/subscription_orders?id=eq.' + encodeURIComponent(orderId), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ period_start: period.period_start, period_end: period.period_end })
  });
}

async function markStatus(access, order, status, extra) {
  const allowed = status === 'refunded' ? 'in.(paid,pending)' : 'eq.pending';
  const rows = await access.service('/rest/v1/subscription_orders?id=eq.' + encodeURIComponent(order.id) +
    '&status=' + allowed + '&select=*', {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status, ...(extra || {}) })
  });
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

async function webhookRoute(request, env, config, fetchImpl) {
  if (request.method !== 'POST') return jsonResponse(405, { error: PAYMOB_ERRORS.method }, { ...JSON_HEADERS, Allow: 'POST' });
  if (!config.hmacSecret) return jsonResponse(503, { error: PAYMOB_ERRORS.disabled }, JSON_HEADERS);

  const raw = await request.text();
  if (raw.length > MAX_WEBHOOK_BYTES) return jsonResponse(413, { error: 'too_large' }, JSON_HEADERS);

  let payload;
  try { payload = JSON.parse(raw); } catch { return jsonResponse(400, { error: PAYMOB_ERRORS.badRequest }, JSON_HEADERS); }
  const obj = payload && payload.obj ? payload.obj : null;
  if (!obj) return jsonResponse(400, { error: PAYMOB_ERRORS.badRequest }, JSON_HEADERS);

  const url = new URL(request.url);
  const signature = url.searchParams.get('hmac') || request.headers.get('x-paymob-hmac') || '';
  let verified = false;
  try { verified = await verifyProcessedSignature(obj, signature, config.hmacSecret); } catch { verified = false; }
  if (!verified) return jsonResponse(401, { error: PAYMOB_ERRORS.badSignature, code: 'bad_signature' }, JSON_HEADERS);

  const access = supabaseAccess(env, fetchImpl);
  if (!access) return jsonResponse(503, { error: PAYMOB_ERRORS.notConfigured }, JSON_HEADERS);

  const paymobOrder = obj.order || {};
  const merchantOrderId = String(paymobOrder.merchant_order_id || '').trim();
  const paymobOrderId = paymobOrder.id === undefined || paymobOrder.id === null ? '' : String(paymobOrder.id);
  const transactionId = obj.id === undefined || obj.id === null ? '' : String(obj.id);
  const success = obj.success === true;
  const pending = obj.pending === true;
  const refunded = obj.is_refunded === true || obj.is_voided === true;
  const amountCents = Number(obj.amount_cents);
  const currency = String(obj.currency || '').toUpperCase();

  let order = null;
  try { order = await findOrder(access, merchantOrderId, paymobOrderId); } catch { order = null; }
  if (!order) {
    await recordEvent(access, {
      merchant_order_id: merchantOrderId.slice(0, 64),
      paymob_transaction_id: transactionId || null,
      kind: 'unknown_order',
      amount_cents: Number.isFinite(amountCents) ? amountCents : null,
      currency: CURRENCY.test(currency) ? currency : null,
      success,
      dedupe_key: transactionId ? 'txn:' + transactionId : 'unknown:' + crypto.randomUUID()
    });
    return jsonResponse(200, { received: true, ignored: 'unknown_order' }, JSON_HEADERS);
  }

  const expectedCents = toCents(order.amount);
  const amountMatches = Number.isFinite(amountCents) && amountCents === expectedCents;
  const currencyMatches = currency === String(order.currency || '').trim().toUpperCase();
  const eventKind = refunded ? 'refund' : (success ? 'processed' : 'failed');

  // The log comes first: the same transaction arriving again stops here, before anything is written.
  const fresh = await recordEvent(access, {
    order_id: order.id,
    merchant_order_id: merchantOrderId.slice(0, 64),
    paymob_transaction_id: transactionId || null,
    kind: eventKind,
    amount_cents: Number.isFinite(amountCents) ? amountCents : null,
    currency: CURRENCY.test(currency) ? currency : null,
    success,
    dedupe_key: transactionId ? 'txn:' + transactionId : 'order:' + order.id + ':' + crypto.randomUUID()
  });
  if (!fresh) {
    // Already handled. A paid order that never got its period means an earlier activation failed
    // after the payment was recorded; say so instead of pretending it is fine, and let the admin
    // panel (or a supervisor) finish it.
    let current = null;
    try { current = await findOrder(access, merchantOrderId, paymobOrderId); } catch { current = null; }
    const missingPeriod = !!(current && current.status === 'paid' && !current.period_start);
    return jsonResponse(200, { received: true, duplicate: true, ...(missingPeriod ? { period_missing: true } : {}) }, JSON_HEADERS);
  }

  if (!amountMatches || !currencyMatches) {
    await recordEvent(access, {
      order_id: order.id,
      merchant_order_id: merchantOrderId.slice(0, 64),
      paymob_transaction_id: transactionId || null,
      kind: 'amount_mismatch',
      amount_cents: Number.isFinite(amountCents) ? amountCents : null,
      currency: CURRENCY.test(currency) ? currency : null,
      success,
      dedupe_key: 'mismatch:' + (transactionId || order.id)
    });
    // Never activate on an amount we did not ask for. The order is left as it was for review.
    return jsonResponse(200, { received: true, ignored: 'amount_mismatch' }, JSON_HEADERS);
  }

  if (refunded) {
    const wasPaid = order.status === 'paid';
    const updated = await markStatus(access, order, 'refunded', { refunded_at: new Date().toISOString() });
    if (!updated) return jsonResponse(200, { received: true, duplicate: true }, JSON_HEADERS);
    if (wasPaid) {
      try {
        await access.service('/rest/v1/member_subscriptions?user_id=eq.' + encodeURIComponent(order.user_id) + '&source=eq.paymob', {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ status: 'canceled', updated_at: new Date().toISOString() })
        });
      } catch { /* the order is still marked refunded; a supervisor can cancel by hand */ }
    }
    return jsonResponse(200, { received: true, status: 'refunded' }, JSON_HEADERS);
  }

  if (!success || pending) {
    const updated = await markStatus(access, order, 'failed', {
      failed_at: new Date().toISOString(),
      paymob_transaction_id: transactionId || null,
      note: pending ? 'authorized_not_captured' : 'declined'
    });
    return jsonResponse(200, { received: true, status: updated ? 'failed' : 'unchanged' }, JSON_HEADERS);
  }

  if (order.status !== 'pending') {
    // Already paid by an earlier callback: nothing to extend.
    return jsonResponse(200, { received: true, duplicate: true }, JSON_HEADERS);
  }

  // The payment is recorded first, and only the request that wins that update extends the
  // subscription. A second callback for the same order can therefore never open a second period.
  const paid = await markPaid(access, order, transactionId);
  if (!paid) return jsonResponse(200, { received: true, duplicate: true }, JSON_HEADERS);

  let period;
  try { period = await activateSubscription(access, order, Date.now()); } catch {
    // The money is recorded on the order; the period is not. Answer 500 so Paymob retries, and
    // the retry reports period_missing instead of silently doing nothing.
    return jsonResponse(500, { error: PAYMOB_ERRORS.upstream, code: 'activation_failed' }, JSON_HEADERS);
  }
  try { await patchOrderPeriod(access, order.id, period); } catch { /* the subscription is already extended */ }
  return jsonResponse(200, { received: true, status: 'paid' }, JSON_HEADERS);
}

async function statusRoute(request, env, config, fetchImpl) {
  if (request.method !== 'GET') return jsonResponse(405, { error: PAYMOB_ERRORS.method }, { ...JSON_HEADERS, Allow: 'GET' });
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return jsonResponse(503, { error: PAYMOB_ERRORS.notConfigured }, JSON_HEADERS);

  let user = null;
  try { user = await authenticate(request, access, fetchImpl); } catch { user = null; }
  if (!user) return jsonResponse(401, { error: PAYMOB_ERRORS.signedOut, code: 'signed_out' }, JSON_HEADERS);

  const ref = String(new URL(request.url).searchParams.get('ref') || '').trim();
  if (!ref || ref.length > 64) return jsonResponse(400, { error: PAYMOB_ERRORS.badRequest }, JSON_HEADERS);

  let order = null;
  try {
    const rows = await access.service('/rest/v1/subscription_orders?select=*&merchant_order_id=eq.' +
      encodeURIComponent(ref) + '&user_id=eq.' + encodeURIComponent(user.id) + '&limit=1');
    order = Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch { return jsonResponse(502, { error: PAYMOB_ERRORS.upstream }, JSON_HEADERS); }
  // Someone else's reference answers exactly like a missing one.
  if (!order) return jsonResponse(404, { error: PAYMOB_ERRORS.orderMissing, code: 'not_found' }, JSON_HEADERS);

  let subscription = null;
  try {
    const rows = await access.service('/rest/v1/member_subscriptions?select=status,plan,current_period_end,source&user_id=eq.' +
      encodeURIComponent(user.id) + '&limit=1');
    const row = Array.isArray(rows) && rows.length ? rows[0] : null;
    subscription = row ? { active: subscriptionActive(row), status: row.status, current_period_end: row.current_period_end } : { active: false, status: 'none', current_period_end: null };
  } catch { subscription = null; }

  return jsonResponse(200, {
    reference: order.merchant_order_id,
    status: order.status,
    plan: order.plan,
    amount: Number(order.amount),
    currency: String(order.currency || '').trim(),
    paid_at: order.paid_at || null,
    period_end: order.period_end || null,
    subscription
  }, JSON_HEADERS);
}

/**
 * Returns a Response for the Paymob routes, or null to let the request continue.
 */
export async function paymobRoute(request, env, fetchImpl) {
  let url;
  try { url = new URL(request.url); } catch { return null; }
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/pay/paymob/')) return null;

  const config = paymobConfig(env);
  if (pathname === '/api/pay/paymob/plans') return plansRoute(request, config);
  if (pathname === '/api/pay/paymob/checkout') return checkoutRoute(request, env, config, fetchImpl);
  if (pathname === '/api/pay/paymob/webhook') return webhookRoute(request, env, config, fetchImpl);
  if (pathname === '/api/pay/paymob/status') return statusRoute(request, env, config, fetchImpl);
  return jsonResponse(404, { error: PAYMOB_ERRORS.notFound });
}
