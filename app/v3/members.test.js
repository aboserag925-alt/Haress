'use strict';
// The badge and the members section come from the server. Nothing here may store or infer
// a subscription locally, or a member could set their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const members = fs.readFileSync(path.join(__dirname, 'members.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const routes = fs.readFileSync(path.join(__dirname, 'routes.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'members.css'), 'utf8');

test('the page carries a subscriber badge, the members section and its own address', () => {
  for (const id of ['memberChip', 'accountMemberBadge', 'members', 'membersStatus', 'membersWelcome', 'membersPreview', 'membersLibrary', 'memberLessons', 'memberArchive', 'memberEarly', 'membersPayCta']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  assert.match(html, /<script defer src="\/v3\/members\.js\?v=[\w-]+"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/v3\/members\.css\?v=[\w-]+">/);
  assert.match(html, /data-v3-target="members"/);
  assert.match(routes, /\['members', '\/v3\/members'/);
});

test('the badge is painted only from the server answer', () => {
  assert.match(members, /\/api\/member\/me/);
  assert.match(members, /function paintBadge\(active\)/);
  assert.match(members, /subscriptionActive\(result\.body\)/);
  assert.doesNotMatch(members, /localStorage\.(?:setItem|getItem)\(\s*['"](?:member|subscri)/i);
  assert.doesNotMatch(members, /isSubscriber\s*=/);
  assert.doesNotMatch(members, /member_subscriptions/);
});

test('the members section asks the server, and a refused member sees the preview', () => {
  assert.match(members, /\/api\/member\/library/);
  assert.match(members, /\/api\/members\/preview/);
  assert.match(members, /result\.status === 403 \|\| result\.status === 401[\s\S]{0,80}loadPreview\(\)/);
});

test('a visitor gets the preview, not a sign-in wall', () => {
  // 401 from /api/member/me means "nobody signed in": that visitor still sees what the section
  // holds and how to join. The full content stays behind the subscription check.
  assert.match(members, /function open\(\)[\s\S]*?return loadPreview\(\);/);
  assert.doesNotMatch(members, /renderSignedOut/);
  assert.match(members, /paintBadge\(false\)/);
});

test('a non-subscriber is told what exists and how to join, not left at a blank wall', () => {
  assert.match(html, /id="membersCountLessons"/);
  assert.match(html, /id="membersCountArchive"/);
  assert.match(html, /id="membersCountEarly"/);
  assert.match(html, /الاشتراك يُفعّل يدويًا من إدارة المجلس/);
  assert.match(html, /id="membersContactTelegram"/);
  assert.match(html, /id="membersContactEmail"/);
  assert.match(members, /function renderPreview\(preview\)/);
});

test('the welcome is shown on first activation and marked read on the server', () => {
  assert.match(members, /welcome_pending/);
  assert.match(members, /\/api\/member\/welcome-seen/);
  assert.match(members, /membersWelcomeEarly/);
  assert.match(css, /\.member-welcome/);
  assert.match(css, /\.member-badge/);
});

test('the runtime opens the section and refreshes the badge when the session changes', () => {
  assert.match(runtime, /'members'/);
  assert.match(runtime, /HaressMembers\.open\(\)/);
  assert.match(runtime, /HaressMembers\.onAuth\(info\.user\)/);
  assert.match(runtime, /HaressMembers\.onAuth\(null\)/);
});
