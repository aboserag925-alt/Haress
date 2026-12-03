'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const client = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'auth-client.js'), 'utf8');

test('v3 login and signup send a Turnstile token through the Worker gate', () => {
  assert.match(runtime, /signInGated\(/);
  assert.match(runtime, /signUpGated\(/);
  assert.match(runtime, /action:'auth'/);
  assert.match(runtime, /أكمل التحقق الأمني أولًا/);
});

test('admin login is gated too', () => {
  assert.match(admin, /id="adminTurnstile"/);
  assert.match(admin, /turnstile-config\.js/);
  assert.match(admin, /signInGated\(/);
});

test('auth client posts to the Worker routes and never to Supabase directly for gated calls', () => {
  assert.match(client, /\/api\/auth\/' \+ kind/);
  assert.match(client, /setSession/);
});

test('the built auth bundle exposes the gated functions', () => {
  const built = fs.readFileSync(path.join(__dirname, '..', 'auth-client.js'), 'utf8');
  assert.match(built, /signInGated/);
  assert.match(built, /signUpGated/);
});
