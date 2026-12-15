'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('../page-source');

const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const admin = readPage(path.join(__dirname, '..', 'admin.html'));
const client = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'auth-client.js'), 'utf8');

test('v3 login and signup pass the Turnstile token to native Supabase Auth', () => {
  assert.match(runtime, /signInGated\(/);
  assert.match(runtime, /signUpGated\(/);
  assert.match(runtime, /action:'auth'/);
  assert.match(runtime, /أكمل التحقق الأمني أولًا/);
  assert.match(client, /auth\.signInWithPassword\(\{ email: email, password: password, options: options \}\)/);
  assert.match(client, /auth\.signUp\(\{ email: email, password: password, options: options \}\)/);
});

test('v3 password reset and retry supply CAPTCHA without consuming it locally', () => {
  assert.match(runtime, /authRecoveryToken\(false\)/);
  assert.match(runtime, /authRecoveryToken\(true\)/);
  assert.match(runtime, /requestPasswordReset\(email,captcha\)/);
  assert.match(client, /resetPasswordForEmail\(email, \{ redirectTo: redirectTo, .*captchaToken/);
  const page = readPage(path.join(__dirname, 'index.html'));
  assert.match(page, /id="recoveryTurnstile"/);
});

test('admin login and password reset supply the same token to Supabase Auth', () => {
  assert.match(admin, /id="adminTurnstile"/);
  assert.match(admin, /turnstile-config\.js/);
  assert.match(admin, /signInGated\(/);
  assert.match(admin, /requestPasswordReset\(email,captcha\)/);
});

test('client never calls Worker auth gate or Siteverify before Supabase verifies token', () => {
  assert.doesNotMatch(client, /\/api\/auth\//);
  assert.doesNotMatch(client, /siteverify/);
  assert.match(client, /signInGated: function/);
  assert.match(client, /signUpGated: function/);
});

test('built auth bundle carries native CAPTCHA and password recovery methods', () => {
  const built = fs.readFileSync(path.join(__dirname, '..', 'auth-client.js'), 'utf8');
  assert.match(built, /signInGated/);
  assert.match(built, /signUpGated/);
  assert.match(built, /requestPasswordReset/);
});
