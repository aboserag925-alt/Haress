import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { hmacSha256Hex, verifyCallbackSignature, buildPaymentRequest, paytabsConfigured, PLANS } from './paytabs.js';

const env = { PAYTABS_ENABLED: 'true', PAYTABS_PROFILE_ID: '123', PAYTABS_SERVER_KEY: 'TEST-KEY-NOT-REAL', PAYTABS_REGION: 'egypt' };
const post = (path, body, headers = {}) => new Request('https://x.test' + path, { method: 'POST', body, headers });

describe('paytabs (disabled design)', () => {
  it('is disabled without secrets or flag, and rejects non-POST', async () => {
    assert.equal(paytabsConfigured({}), false);
    assert.equal(paytabsConfigured({ ...env, PAYTABS_ENABLED: 'false' }), false);
    assert.equal(paytabsConfigured({ ...env, PAYTABS_REGION: 'mars' }), false);
    assert.equal(paytabsConfigured(env), true);
    assert.equal((await handleRequest(post('/api/pay/paytabs/checkout', '{}'), {}, async () => { throw new Error('no'); })).status, 503);
    assert.equal((await handleRequest(new Request('https://x.test/api/pay/paytabs/webhook'), env, async () => null)).status, 405);
  });
  it('verifies the HMAC-SHA256 signature of the raw body', async () => {
    const raw = '{"tran_ref":"T1","payment_result":{"response_status":"A"}}';
    const sig = await hmacSha256Hex(env.PAYTABS_SERVER_KEY, raw);
    assert.equal(await verifyCallbackSignature(raw, sig, env.PAYTABS_SERVER_KEY), true);
    assert.equal(await verifyCallbackSignature(raw + ' ', sig, env.PAYTABS_SERVER_KEY), false);
    assert.equal(await verifyCallbackSignature(raw, '', env.PAYTABS_SERVER_KEY), false);
    const ok = await handleRequest(post('/api/pay/paytabs/webhook', raw, { Signature: sig }), env, null);
    assert.deepEqual(await ok.json(), { received: true, paid: true });
    const bad = await handleRequest(post('/api/pay/paytabs/webhook', raw, { Signature: 'abc' }), env, null);
    assert.equal(bad.status, 401);
  });
  it('checkout refuses while prices are not approved and never takes amounts from the browser', async () => {
    assert.ok(Object.values(PLANS).every((p) => p.amount === null));
    assert.equal(buildPaymentRequest(env, 'basic', 'c1', 'https://x.test'), null);
    const res = await handleRequest(post('/api/pay/paytabs/checkout', JSON.stringify({ plan: 'basic', amount: 1 })), env, async () => { throw new Error('must not call'); });
    assert.equal(res.status, 409);
    PLANS.basic.amount = 100;
    const payload = buildPaymentRequest(env, 'basic', 'c1', 'https://x.test');
    PLANS.basic.amount = null;
    assert.equal(payload.cart_amount, 100);
    assert.equal(payload.callback, 'https://x.test/api/pay/paytabs/webhook');
  });
});
