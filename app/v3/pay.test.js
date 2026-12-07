'use strict';
// The payment page must never decide on its own that a subscription is active: it asks the
// Worker, and the Worker is the only place that has seen a signed Paymob callback.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = __dirname;
const html = fs.readFileSync(path.join(dir, 'pay.html'), 'utf8');
const script = fs.readFileSync(path.join(dir, 'pay.js'), 'utf8');
const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const members = fs.readFileSync(path.join(dir, 'members.js'), 'utf8');

test('the payment page is Arabic, RTL, and kept out of search results', () => {
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /<h1>إتمام الاشتراك<\/h1>/);
  assert.match(html, /<script defer src="\/v3\/pay\.js\?v=[\w-]+"><\/script>/);
  assert.match(html, /<script defer src="\/auth-client\.js\?v=[\w-]+"><\/script>/);
});

test('the page shows both plans, the result of the payment, and the manual path', () => {
  for (const id of ['payChoose', 'payPlans', 'payResult', 'payResultTitle', 'payResultBody', 'payStatus', 'payManual']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  assert.match(html, /https:\/\/t\.me\/kha171976/);
  assert.match(html, /mailto:hello@horrass96\.com/);
  assert.match(html, /href="\/v3\/refund\.html"/);
  // No card field is ever collected by this page.
  assert.doesNotMatch(html, /<input[^>]+(card|pan|cvv|expiry)/i);
});

test('the page asks the server for the plans, the checkout and the order state', () => {
  assert.match(script, /\/api\/pay\/paymob\/plans/);
  assert.match(script, /\/api\/pay\/paymob\/checkout/);
  assert.match(script, /\/api\/pay\/paymob\/status\?ref=/);
  assert.match(script, /method: 'POST', body: \{ plan: plan\.id \}/);
});

test('the browser return from Paymob is not treated as proof of payment', () => {
  // The success parameter only picks the first message; the state comes from /status.
  assert.match(script, /params\.get\('success'\)/);
  assert.match(script, /function describeStatus\(order\)/);
  assert.match(script, /order\.status === 'paid'/);
  assert.doesNotMatch(script, /localStorage\.(?:setItem|getItem)\(\s*['"](?:member|subscri)/i);
  assert.doesNotMatch(script, /subscription_active\s*=\s*true/);
});

test('the checkout only leaves for a Paymob address', () => {
  assert.match(script, /paymob\\.com/);
  assert.match(script, /window\.location\.href = target/);
});

test('the members section offers the card path only when the server says it is on', () => {
  assert.match(index, /id="membersPayCta"[^>]*hidden/);
  assert.match(index, /id="membersPayNote"[^>]*hidden/);
  assert.match(members, /\/api\/pay\/paymob\/plans/);
  assert.match(members, /show\(cta, enabled\)/);
  // The sign-in wall in front of a visitor is gone.
  assert.doesNotMatch(index, /id="membersSignedOut"/);
  assert.doesNotMatch(members, /renderSignedOut/);
});
