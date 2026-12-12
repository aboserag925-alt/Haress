'use strict';
// The badge and the members section come from the server. Nothing here may store or infer
// a subscription locally, or a member could set their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('../page-source.js');

const html = readPage(path.join(__dirname, 'index.html'));
const members = fs.readFileSync(path.join(__dirname, 'members.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const routes = fs.readFileSync(path.join(__dirname, 'routes.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'members.css'), 'utf8');

test('the page carries a subscriber badge, the members section and its own address', () => {
  for (const id of ['memberChip', 'accountMemberBadge', 'members', 'membersStatus', 'membersWelcome', 'membersPreview', 'membersLibrary', 'memberLessons', 'memberArchive', 'memberEarly', 'membersSignedOut']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  assert.match(html, /<script data-haress-web-only defer src="\/v3\/members\.js\?v=[\w-]+"><\/script>/);
  assert.ok(fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'build', 'build-v3-css.mjs'), 'utf8').includes("'members.css'"), 'members.css ships inside the site.css bundle');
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
  assert.match(members, /result\.status === 403[\s\S]{0,120}loadPreview\(\)/);
  assert.match(members, /result\.status === 401/);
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

test('reader uses same-origin member status and never requests sales preview', async () => {
  const vm = require('node:vm');
  const els = new Map();
  const document = {
    documentElement: { getAttribute: () => 'true' },
    getElementById(id) {
      if (!els.has(id)) els.set(id, { hidden: false, textContent: '', classList: { toggle() {} } });
      return els.get(id);
    },
    readyState: 'loading',
    addEventListener() {}
  };
  const window = { AHL_API_BASE_URL: 'https://elsewhere.example', localStorage: { length: 0 },
    ahlAuth: { getAccessToken: async () => 'test-session' } };
  const calls = [];
  vm.runInNewContext(members, { document, window, fetch: async (url, init) => {
    calls.push(url);
    assert.equal(init.headers.Authorization, 'Bearer test-session');
    return { status: 200, json: async () => ({ subscription: { active: false } }) };
  } });
  await window.HaressMembers.open();
  assert.deepEqual(calls, ['/api/member/me']);
  assert.equal(els.get('membersStatus').textContent, 'غير مشترك.');
  assert.equal(els.get('membersPreview').hidden, true);
  assert.equal(els.get('membersLibrary').hidden, true);
});
