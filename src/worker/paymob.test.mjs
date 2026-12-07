// The subscription can be opened by a payment, so these tests pin the four things that make that
// safe: the signature is checked before anything is written, an order is paid at most once, the
// amount charged is the one the server decided, and a failure never opens the section.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import {
  paymobRoute,
  paymobConfig,
  paymobPlans,
  pricingReady,
  toCents,
  processedHmacString,
  verifyProcessedSignature,
  hmacSha512Hex,
  safeEqualHex,
  PAYMOB_PLANS,
  PAYMOB_ERRORS
} from './paymob.js';

const SUPABASE = 'uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const HMAC_SECRET = 'hmac-secret-test';

function env(overrides) {
  return {
    DEPLOYMENT_ENV: 'test',
    SUPABASE_URL: 'https://' + SUPABASE,
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    PAYMOB_ENABLED: 'true',
    PAYMOB_API_KEY: 'api-key-test',
    PAYMOB_HMAC_SECRET: HMAC_SECRET,
    PAYMOB_INTEGRATION_ID_CARD: '4567',
    PAYMOB_IFRAME_ID: '9999',
    PAYMOB_CURRENCY: 'EGP',
    PAYMOB_AMOUNT_MONTHLY: '250',
    PAYMOB_AMOUNT_YEARLY: '2500',
    ...(overrides || {})
  };
}

const TOKENS = {
  'member-token': { id: 'user-1', email: 'member@example.test' },
  'other-token': { id: 'user-2', email: 'other@example.test' }
};

/**
 * A small in-memory stand-in for PostgREST and Paymob: enough of the filter grammar to run the
 * real route code (eq./in./limit/on_conflict) and to see exactly what was written.
 */
function makeFake(options) {
  const opts = options || {};
  const tables = {
    subscription_orders: [],
    subscription_payment_events: [],
    member_subscriptions: [],
    ...(opts.tables || {})
  };
  const calls = [];
  let sequence = 0;
  const reply = (status, payload) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  });

  function filtersOf(search) {
    const filters = [];
    for (const [key, value] of new URLSearchParams(search)) {
      if (['select', 'limit', 'on_conflict', 'order'].includes(key)) continue;
      filters.push([key, value]);
    }
    return filters;
  }
  function matches(row, filters) {
    return filters.every(([column, expression]) => {
      if (expression.startsWith('eq.')) return String(row[column]) === expression.slice(3);
      if (expression.startsWith('in.(')) return expression.slice(4, -1).split(',').includes(String(row[column]));
      return true;
    });
  }

  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const method = (init && init.method) || 'GET';
    const headers = new Headers((init && init.headers) || {});
    const body = init && init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path: target.pathname + target.search, host: target.hostname, body, prefer: headers.get('prefer') });

    if (target.hostname === 'accept.paymob.com') {
      if (target.pathname === '/api/auth/tokens') return reply(200, { token: 'paymob-auth-token' });
      if (target.pathname === '/api/ecommerce/orders') return reply(200, { id: 555001 });
      if (target.pathname === '/api/acceptance/payment_keys') return reply(200, { token: 'payment-token-1' });
      return reply(404, {});
    }
    if (target.hostname !== SUPABASE) return reply(500, {});

    if (target.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') || '').replace(/^Bearer /, '');
      return TOKENS[token] ? reply(200, TOKENS[token]) : reply(401, {});
    }
    if (target.pathname === '/auth/v1/admin/users') return reply(200, { users: [] });
    if (target.pathname === '/rest/v1/admin_users') return reply(200, []);

    const table = target.pathname.replace('/rest/v1/', '');
    const rows = tables[table];
    if (!rows) return reply(404, {});
    const filters = filtersOf(target.search);
    const params = new URLSearchParams(target.search);

    if (method === 'GET') {
      return reply(200, rows.filter((row) => matches(row, filters)));
    }
    if (method === 'POST') {
      const incoming = Array.isArray(body) ? body : [body];
      const conflict = params.get('on_conflict');
      const ignore = String(headers.get('prefer') || '').includes('ignore-duplicates');
      const merge = String(headers.get('prefer') || '').includes('merge-duplicates');
      const written = [];
      for (const item of incoming) {
        let existing = null;
        if (conflict) existing = rows.find((row) => String(row[conflict]) === String(item[conflict]));
        if (existing && ignore) continue; // the duplicate is dropped, and no row comes back
        sequence += 1;
        if (existing && merge) {
          Object.assign(existing, item);
          written.push(existing);
          continue;
        }
        const row = { id: 'row-' + sequence, created_at: new Date().toISOString(), ...item };
        rows.push(row);
        written.push(row);
      }
      return reply(201, written);
    }
    if (method === 'PATCH') {
      const hits = rows.filter((row) => matches(row, filters));
      hits.forEach((row) => Object.assign(row, body));
      if (String(headers.get('prefer') || '').includes('return=representation')) return reply(200, hits);
      return reply(204, null);
    }
    return reply(405, {});
  }

  return { fetchImpl, calls, tables };
}

function jsonRequest(path, options) {
  const opts = options || {};
  const headers = {};
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(ORIGIN + path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
}

function orderRow(overrides) {
  return {
    id: 'order-1',
    user_id: 'user-1',
    plan: 'monthly',
    amount: 250,
    currency: 'EGP',
    status: 'pending',
    merchant_order_id: 'hrs_11111111-1111-4111-8111-111111111111',
    paymob_order_id: '555001',
    paymob_transaction_id: null,
    period_start: null,
    period_end: null,
    ...(overrides || {})
  };
}

function transaction(overrides) {
  const base = {
    id: 900100,
    amount_cents: 25000,
    created_at: '2026-12-07T12:00:00.000000',
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    integration_id: 4567,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: 555001, merchant_order_id: 'hrs_11111111-1111-4111-8111-111111111111' },
    owner: 778899,
    pending: false,
    source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' },
    success: true
  };
  return { ...base, ...(overrides || {}) };
}

async function signedWebhook(obj, options) {
  const opts = options || {};
  const raw = JSON.stringify({ type: 'TRANSACTION', obj });
  const signature = opts.signature !== undefined
    ? opts.signature
    : await hmacSha512Hex(opts.secret || HMAC_SECRET, processedHmacString(obj));
  const query = signature ? '?hmac=' + signature : '';
  return new Request(ORIGIN + '/api/pay/paymob/webhook' + query, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw
  });
}

/* ---------- configuration and the money ---------- */

test('nothing is charged while the EGP amount is unset, and EGP is the default currency', async () => {
  const bare = makeFake();
  const response = await paymobRoute(jsonRequest('/api/pay/paymob/plans'), env({
    PAYMOB_AMOUNT_MONTHLY: '', PAYMOB_AMOUNT_YEARLY: ''
  }), bare.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.enabled, false);
  assert.equal(body.currency, 'EGP');
  assert.equal(body.reason, 'pricing_unconfirmed');
  assert.deepEqual(body.plans.map((plan) => plan.amount), [null, null]);
  // The shipped defaults are still unset: the displayed USD prices are not touched here.
  assert.equal(PAYMOB_PLANS.monthly.amount, null);
  assert.equal(PAYMOB_PLANS.monthly.currency, 'EGP');
  assert.equal(PAYMOB_PLANS.yearly.days, 365);
});

test('every key is needed before the checkout is considered configured', () => {
  assert.equal(paymobConfig(env()).configured, true);
  for (const key of ['PAYMOB_API_KEY', 'PAYMOB_HMAC_SECRET', 'PAYMOB_INTEGRATION_ID_CARD', 'PAYMOB_IFRAME_ID']) {
    assert.equal(paymobConfig(env({ [key]: '' })).configured, false, key + ' is required');
  }
  assert.equal(paymobConfig(env({ PAYMOB_ENABLED: 'false' })).configured, false);
  assert.equal(paymobConfig(env({ PAYMOB_AMOUNT_MONTHLY: '' })).pricingReady, false);
  assert.equal(pricingReady(paymobPlans(env())), true);
  assert.equal(toCents(250), 25000);
  assert.equal(toCents('249.99'), 24999);
  assert.equal(toCents(0), null);
});

/* ---------- the signature ---------- */

test('the signed string is the documented field order, values untouched', () => {
  const obj = transaction();
  assert.equal(
    processedHmacString(obj),
    '25000' + '2026-12-07T12:00:00.000000' + 'EGP' + 'false' + 'false' + '900100' + '4567' +
    'true' + 'false' + 'false' + 'false' + 'true' + 'false' + '555001' + '778899' + 'false' +
    '2346' + 'MasterCard' + 'card' + 'true'
  );
  // A missing value contributes an empty string, never "undefined" or "null".
  assert.equal(processedHmacString({ amount_cents: 100, success: true }).startsWith('100'), true);
  assert.equal(processedHmacString({ amount_cents: 100 }).includes('undefined'), false);
  assert.equal(processedHmacString({ amount_cents: 100 }).includes('null'), false);
});

test('HMAC-SHA512 is checked against the raw body, and any change breaks it', async () => {
  const obj = transaction();
  const signature = await hmacSha512Hex(HMAC_SECRET, processedHmacString(obj));
  assert.equal(await verifyProcessedSignature(obj, signature, HMAC_SECRET), true);
  assert.equal(await verifyProcessedSignature(obj, signature.toUpperCase(), HMAC_SECRET), true);
  assert.equal(await verifyProcessedSignature(obj, signature, 'another-secret'), false);
  assert.equal(await verifyProcessedSignature(obj, '', HMAC_SECRET), false);
  assert.equal(await verifyProcessedSignature({ ...obj, amount_cents: 1 }, signature, HMAC_SECRET), false);
  assert.equal(await verifyProcessedSignature({ ...obj, success: false }, signature, HMAC_SECRET), false);
  assert.equal(safeEqualHex('abcd', 'abcd'), true);
  assert.equal(safeEqualHex('abcd', 'abce'), false);
  assert.equal(safeEqualHex('', ''), false);
});

test('a bad signature is refused and writes nothing', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction(), { signature: 'deadbeef' }), env(), fake.fetchImpl);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'bad_signature');
  assert.equal(fake.tables.subscription_orders[0].status, 'pending');
  assert.equal(fake.tables.member_subscriptions.length, 0);
  assert.equal(fake.tables.subscription_payment_events.length, 0);
});

test('a webhook with no HMAC secret configured is refused rather than trusted', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction()), env({ PAYMOB_HMAC_SECRET: '' }), fake.fetchImpl);
  assert.equal(response.status, 503);
  assert.equal(fake.tables.subscription_orders[0].status, 'pending');
});

/* ---------- a successful payment ---------- */

test('a verified payment marks the order paid and opens the subscription for its period', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction()), env(), fake.fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, status: 'paid' });

  const order = fake.tables.subscription_orders[0];
  assert.equal(order.status, 'paid');
  assert.equal(order.paymob_transaction_id, '900100');
  assert.ok(order.paid_at);
  const days = (Date.parse(order.period_end) - Date.parse(order.period_start)) / 86400000;
  assert.equal(days, 30);

  const subscription = fake.tables.member_subscriptions[0];
  assert.equal(subscription.user_id, 'user-1');
  assert.equal(subscription.status, 'active');
  assert.equal(subscription.source, 'paymob');
  assert.equal(subscription.plan, 'monthly');
  assert.equal(subscription.current_period_end, order.period_end);
  assert.equal(fake.tables.subscription_payment_events.length, 1);
  assert.equal(fake.tables.subscription_payment_events[0].kind, 'processed');
});

test('the same callback twice pays once and does not extend the period again', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const first = await paymobRoute(await signedWebhook(transaction()), env(), fake.fetchImpl);
  assert.equal((await first.json()).status, 'paid');
  const periodEnd = fake.tables.subscription_orders[0].period_end;

  const second = await paymobRoute(await signedWebhook(transaction()), env(), fake.fetchImpl);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { received: true, duplicate: true });
  assert.equal(fake.tables.subscription_orders[0].period_end, periodEnd);
  assert.equal(fake.tables.member_subscriptions.length, 1);
  assert.equal(fake.tables.subscription_payment_events.length, 1, 'the duplicate leaves no second event');
});

test('a second transaction on an order that is already paid changes nothing', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow({ status: 'paid', period_end: '2027-01-06T00:00:00.000Z' })] } });
  const response = await paymobRoute(await signedWebhook(transaction({ id: 900101 })), env(), fake.fetchImpl);
  assert.deepEqual(await response.json(), { received: true, duplicate: true });
  assert.equal(fake.tables.member_subscriptions.length, 0);
});

test('a declined payment marks the order failed and opens nothing', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction({ success: false })), env(), fake.fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, status: 'failed' });
  assert.equal(fake.tables.subscription_orders[0].status, 'failed');
  assert.ok(fake.tables.subscription_orders[0].failed_at);
  assert.equal(fake.tables.member_subscriptions.length, 0);
});

test('an authorized but uncaptured transaction does not open the subscription', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction({ pending: true, is_auth: true })), env(), fake.fetchImpl);
  assert.deepEqual(await response.json(), { received: true, status: 'failed' });
  assert.equal(fake.tables.member_subscriptions.length, 0);
});

test('a callback for an amount the server did not ask for is ignored', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction({ amount_cents: 100 })), env(), fake.fetchImpl);
  assert.deepEqual(await response.json(), { received: true, ignored: 'amount_mismatch' });
  assert.equal(fake.tables.subscription_orders[0].status, 'pending');
  assert.equal(fake.tables.member_subscriptions.length, 0);
  assert.equal(fake.tables.subscription_payment_events.some((event) => event.kind === 'amount_mismatch'), true);
});

test('a callback in another currency is ignored', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow()] } });
  const response = await paymobRoute(await signedWebhook(transaction({ currency: 'USD' })), env(), fake.fetchImpl);
  assert.deepEqual(await response.json(), { received: true, ignored: 'amount_mismatch' });
  assert.equal(fake.tables.member_subscriptions.length, 0);
});

test('a callback for an order this site never created is recorded and ignored', async () => {
  const fake = makeFake();
  const response = await paymobRoute(await signedWebhook(transaction()), env(), fake.fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, ignored: 'unknown_order' });
  assert.equal(fake.tables.subscription_payment_events[0].kind, 'unknown_order');
  assert.equal(fake.tables.member_subscriptions.length, 0);
});

test('an early renewal extends from the paid period, not from today', async () => {
  const future = new Date(Date.now() + 10 * 86400000).toISOString();
  const fake = makeFake({
    tables: {
      subscription_orders: [orderRow()],
      member_subscriptions: [{ user_id: 'user-1', status: 'active', plan: 'monthly', current_period_end: future, source: 'paymob' }]
    }
  });
  await paymobRoute(await signedWebhook(transaction()), env(), fake.fetchImpl);
  const subscription = fake.tables.member_subscriptions[0];
  const added = (Date.parse(subscription.current_period_end) - Date.parse(future)) / 86400000;
  assert.equal(added, 30);
});

test('a refund cancels a subscription this gateway opened', async () => {
  const fake = makeFake({
    tables: {
      subscription_orders: [orderRow({ status: 'paid', period_end: new Date(Date.now() + 20 * 86400000).toISOString() })],
      member_subscriptions: [{ user_id: 'user-1', status: 'active', plan: 'monthly', current_period_end: new Date(Date.now() + 20 * 86400000).toISOString(), source: 'paymob' }]
    }
  });
  const response = await paymobRoute(await signedWebhook(transaction({ is_refunded: true })), env(), fake.fetchImpl);
  assert.deepEqual(await response.json(), { received: true, status: 'refunded' });
  assert.equal(fake.tables.subscription_orders[0].status, 'refunded');
  assert.equal(fake.tables.member_subscriptions[0].status, 'canceled');
});

test('a refund leaves a subscription a supervisor activated by hand alone', async () => {
  const fake = makeFake({
    tables: {
      subscription_orders: [orderRow({ status: 'paid' })],
      member_subscriptions: [{ user_id: 'user-1', status: 'active', plan: 'monthly', current_period_end: new Date(Date.now() + 20 * 86400000).toISOString(), source: 'manual' }]
    }
  });
  await paymobRoute(await signedWebhook(transaction({ is_refunded: true })), env(), fake.fetchImpl);
  assert.equal(fake.tables.subscription_orders[0].status, 'refunded');
  assert.equal(fake.tables.member_subscriptions[0].status, 'active');
});

/* ---------- the checkout ---------- */

test('the checkout needs a signed-in member', async () => {
  const fake = makeFake();
  const response = await paymobRoute(jsonRequest('/api/pay/paymob/checkout', { method: 'POST', body: { plan: 'monthly' } }), env(), fake.fetchImpl);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'signed_out');
  assert.equal(fake.calls.some((call) => call.host === 'accept.paymob.com'), false);
});

test('the checkout refuses to start while the amount is not set', async () => {
  const fake = makeFake();
  const response = await paymobRoute(
    jsonRequest('/api/pay/paymob/checkout', { method: 'POST', token: 'member-token', body: { plan: 'monthly' } }),
    env({ PAYMOB_AMOUNT_MONTHLY: '' }), fake.fetchImpl
  );
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'pricing_unconfirmed');
  assert.equal(fake.calls.some((call) => call.host === 'accept.paymob.com'), false);
});

test('a paid plan is charged at the server amount, whatever the browser sends', async () => {
  const fake = makeFake();
  const response = await paymobRoute(
    jsonRequest('/api/pay/paymob/checkout', {
      method: 'POST', token: 'member-token', body: { plan: 'yearly', amount: 1, currency: 'USD', amount_cents: 100 }
    }),
    env(), fake.fetchImpl
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.plan, 'yearly');
  assert.match(body.reference, /^hrs_[0-9a-f-]{36}$/);
  assert.equal(
    body.redirect_url,
    'https://accept.paymob.com/api/acceptance/iframes/9999?payment_token=payment-token-1'
  );

  const order = fake.tables.subscription_orders[0];
  assert.equal(order.user_id, 'user-1');
  assert.equal(order.plan, 'yearly');
  assert.equal(order.amount, 2500);
  assert.equal(order.currency, 'EGP');
  assert.equal(order.status, 'pending');
  assert.equal(order.merchant_order_id, body.reference);

  const paymobOrder = fake.calls.find((call) => call.path === '/api/ecommerce/orders');
  assert.equal(paymobOrder.body.amount_cents, 250000);
  assert.equal(paymobOrder.body.currency, 'EGP');
  assert.equal(paymobOrder.body.merchant_order_id, body.reference);
  const paymentKey = fake.calls.find((call) => call.path === '/api/acceptance/payment_keys');
  assert.equal(paymentKey.body.integration_id, 4567);
  assert.equal(paymentKey.body.amount_cents, 250000);
  assert.equal(paymentKey.body.order_id, 555001);
  assert.equal(paymentKey.body.billing_data.email, 'member@example.test');
});

test('an unknown plan is refused before any order is written', async () => {
  const fake = makeFake();
  const response = await paymobRoute(
    jsonRequest('/api/pay/paymob/checkout', { method: 'POST', token: 'member-token', body: { plan: 'lifetime' } }),
    env(), fake.fetchImpl
  );
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'unknown_plan');
  assert.equal(fake.tables.subscription_orders.length, 0);
});

test('a gateway that fails leaves the order failed and returns no redirect', async () => {
  const fake = makeFake();
  const broken = async (url, init) => {
    if (new URL(String(url)).hostname === 'accept.paymob.com') {
      return { ok: false, status: 500, json: async () => ({}), text: async () => '{}' };
    }
    return fake.fetchImpl(url, init);
  };
  const response = await paymobRoute(
    jsonRequest('/api/pay/paymob/checkout', { method: 'POST', token: 'member-token', body: { plan: 'monthly' } }),
    env(), broken
  );
  assert.equal(response.status, 502);
  assert.equal((await response.json()).code, 'gateway');
  assert.equal(fake.tables.subscription_orders[0].status, 'failed');
});

/* ---------- the result page ---------- */

test('the payer can read their own order, and only their own', async () => {
  const fake = makeFake({ tables: { subscription_orders: [orderRow({ status: 'paid', period_end: '2027-01-06T00:00:00.000Z' })] } });
  const own = await paymobRoute(
    jsonRequest('/api/pay/paymob/status?ref=hrs_11111111-1111-4111-8111-111111111111', { token: 'member-token' }),
    env(), fake.fetchImpl
  );
  assert.equal(own.status, 200);
  const body = await own.json();
  assert.equal(body.status, 'paid');
  assert.equal(body.amount, 250);
  assert.equal(body.currency, 'EGP');

  const stranger = await paymobRoute(
    jsonRequest('/api/pay/paymob/status?ref=hrs_11111111-1111-4111-8111-111111111111', { token: 'other-token' }),
    env(), fake.fetchImpl
  );
  assert.equal(stranger.status, 404);

  const anonymous = await paymobRoute(
    jsonRequest('/api/pay/paymob/status?ref=hrs_11111111-1111-4111-8111-111111111111'),
    env(), fake.fetchImpl
  );
  assert.equal(anonymous.status, 401);
});

test('the Paymob routes are mounted on the Worker and unknown ones answer 404', async () => {
  const fake = makeFake();
  const plans = await handleRequest(new Request(ORIGIN + '/api/pay/paymob/plans'), env(), fake.fetchImpl);
  assert.equal(plans.status, 200);
  assert.equal((await plans.json()).enabled, true);
  const missing = await handleRequest(new Request(ORIGIN + '/api/pay/paymob/refund'), env(), fake.fetchImpl);
  assert.equal(missing.status, 404);
  // The disabled design that came before this one is still answered by its own module.
  const paytabs = await handleRequest(new Request(ORIGIN + '/api/pay/paytabs/webhook', { method: 'POST', body: '{}' }), {}, fake.fetchImpl);
  assert.equal(paytabs.status, 503);
});

test('nothing about the account keys is ever returned to the browser', async () => {
  const fake = makeFake();
  const response = await paymobRoute(jsonRequest('/api/pay/paymob/plans'), env(), fake.fetchImpl);
  const serialized = JSON.stringify(await response.json());
  for (const value of ['api-key-test', HMAC_SECRET, '9999', '4567']) {
    assert.equal(serialized.includes(value), false, 'leaked ' + value);
  }
  assert.equal(PAYMOB_ERRORS.signedOut.length > 0, true);
});
