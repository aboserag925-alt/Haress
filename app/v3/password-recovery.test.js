'use strict';
// Password recovery: a visible «نسيت كلمة المرور» entry, and a screen that opens when the
// recovery link lands so a new password can actually be set and confirmed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('../page-source');

const page = readPage(path.join(__dirname, 'index.html'));
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const admin = readPage(path.join(__dirname, '..', 'admin.html'));

test('the account scene offers «نسيت كلمة المرور» as its own visible line', () => {
  assert.match(page, /<p class="auth-reset-line"><button id="resetPasswordBtn" class="link-action" type="button">نسيت كلمة المرور؟<\/button><\/p>/);
  assert.match(page, /id="passwordResetPanel"/);
  assert.match(page, /id="newAuthPassword2"/);
  assert.match(page, /id="recoveryRetryBtn"/);
});

test('the reset entry asks Supabase to send the recovery email for the typed address', () => {
  assert.match(runtime, /\$\('resetPasswordBtn'\)\.addEventListener\('click',async function\(\)\{/);
  assert.match(runtime, /window\.ahlAuth\.requestPasswordReset\(email,captcha\)/);
  assert.match(runtime, /أدخل بريدك الإلكتروني الصحيح أولًا/);
});

test('a recovery link opens the panel from the URL, even before the auth client loads', () => {
  assert.match(runtime, /function recoveryFromUrl\(\)/);
  assert.match(runtime, /type=recovery/);
  assert.match(runtime, /if\(recoveryFromUrl\(\)\)\{startAuth\(\);showRecoveryPanel/);
  assert.match(runtime, /state\.recovery=true/);
  assert.match(runtime, /if\(state\.recovery\)\{\$\('passwordResetPanel'\)\.hidden=false/);
});

test('saving a new password needs both fields, then confirms it and clears the tokens', () => {
  assert.match(runtime, /if\(password!==again\)\{status\('authMessage','الكلمتان غير متطابقتين/);
  assert.match(runtime, /window\.ahlAuth\.updatePassword\(password\)/);
  assert.match(runtime, /state\.recovery=false;clearRecoveryUrl\(\)/);
  assert.match(runtime, /تم تحديث كلمة المرور\. يمكنك الدخول بها الآن\./);
});

test('an expired link says so and offers a new one', () => {
  assert.match(runtime, /recoveryErrorFromUrl/);
  assert.match(runtime, /انتهت صلاحية رابط الاستعادة أو استُخدم من قبل/);
  assert.match(runtime, /recoveryRetryBtn/);
});

test('the admin sign-in carries the same recovery entry and screen', () => {
  assert.match(admin, /id="adminResetBtn"/);
  assert.match(admin, /id="adminResetPanel"/);
  assert.match(admin, /id="adminNewPassword"/);
  assert.match(admin, /id="adminNewPassword2"/);
  assert.match(admin, /function askForAdminReset\(\)/);
  assert.match(admin, /function saveAdminPassword\(\)/);
  assert.match(admin, /if\(adminRecoveryFromUrl\(\)\)showAdminRecovery/);
  assert.match(admin, /state\.event==='PASSWORD_RECOVERY'/);
});
