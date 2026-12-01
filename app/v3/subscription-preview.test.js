const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(__dirname, 'subscription-preview.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const P = require('./subscription-preview.js');
test('one confirmed number for both methods', () => {
  assert.equal(P.NUMBER, '01001965665');
  assert.ok(P.NAMES.instapay && P.NAMES.vodafone);
  assert.match(html, /id="subNumber">01001965665</);
});
test('screen is wired but hidden by default, and the nav entry is hidden', () => {
  assert.match(html, /<section id="subscribe" hidden/);
  assert.match(html, /id="t10"[^>]*hidden/);
  assert.match(runtime, /'mybooks','subscribe'\]/);
  assert.match(html, /subscription-preview\.js\?v=/);
});
test('preview has no payment, network or storage code and no invented prices', () => {
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|supabase|stripe|paymob/i);
  const section = html.slice(html.indexOf('id="subscribe"'), html.indexOf('id="about"'));
  assert.doesNotMatch(section, /\d+\s*(دولار|جنيه|USD|EGP|\$)/);
  assert.match(section, /disabled>إرسال التأكيد/);
});
