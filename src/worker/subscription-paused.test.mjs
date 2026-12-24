import test from 'node:test';
import assert from 'node:assert/strict';
import { isSubscriptionPath, subscriptionPausedRoute, PAYMENTS_PAUSED } from './subscription-paused.js';

test('the pause switch is on during the Play review', () => {
  assert.equal(PAYMENTS_PAUSED, true);
});

test('the paused path covers every form the site used', () => {
  for (const path of ['/v3/subscription', '/v3/subscription/', '/v3/subscription.html', '/v3/%73ubscription.html', '/v3/Subscription']) {
    assert.equal(isSubscriptionPath(path), true, path);
  }
  for (const path of ['/v3/subscribe-now', '/v3/', '/v3/terms', '/subscription', '/v3/subscription-x']) {
    assert.equal(isSubscriptionPath(path), false, path);
  }
});

test('GET /v3/subscription answers «غير متاح حاليًا» with no price on the page', async () => {
  for (const path of ['/v3/subscription', '/v3/subscription.html', '/v3/%73ubscription.html']) {
    const response = subscriptionPausedRoute(new Request('https://horrass96.com' + path));
    assert.ok(response, path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /الاشتراك غير متاح حاليًا/);
    assert.doesNotMatch(html, /دولار|٥|50|price|checkout/i, path + ' shows a price');
    assert.match(html, /href="\/v3\/library"/);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  }
});

test('HEAD answers without a body and other methods are refused', () => {
  const head = subscriptionPausedRoute(new Request('https://horrass96.com/v3/subscription', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  const post = subscriptionPausedRoute(new Request('https://horrass96.com/v3/subscription', { method: 'POST', body: '{}' }));
  assert.equal(post.status, 405);
});

test('every other path is left to the rest of the site', () => {
  assert.equal(subscriptionPausedRoute(new Request('https://horrass96.com/v3/library')), null);
  assert.equal(subscriptionPausedRoute(new Request('https://horrass96.com/v3/terms')), null);
  assert.equal(subscriptionPausedRoute(new Request('https://horrass96.com/')), null);
});
