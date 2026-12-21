'use strict';
// A supervisor turns a subscription on and off from the panel; the page only calls the
// Worker, which checks the supervisor and writes with the service role.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('./page-source');

const page = readPage(path.join(__dirname, 'admin.html'));

test('the panel has a members tab with its own panel and hide rule', () => {
  assert.match(page, /data-tab="members"/);
  assert.match(page, /id="membersPanel" data-tabpanel="members" hidden/);
  assert.match(page, /body:not\(\[data-active-tab="members"\]\) \[data-tabpanel="members"\]/);
  assert.match(page, /TABS=\['home','lectures','library','add','supervisors','members','assistant','qa','daily','forum','audit','stats'\]/);
});

test('the tab offers activation, the member list and the early-access form', () => {
  for (const id of ['memberForm', 'memberEmail', 'memberDays', 'activateMemberBtn', 'memberSearch', 'memberList', 'memberStatus', 'earlyForm', 'earlyTitle', 'earlyUrl', 'earlyKind', 'earlyWhen', 'earlyList', 'earlyStatus']) {
    assert.ok(page.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  assert.match(page, /const membersApi=apiBase\+'\/api\/admin\/members'/);
  assert.match(page, /const memberSubApi=apiBase\+'\/api\/admin\/members\/subscription'/);
  assert.match(page, /const earlyApi=apiBase\+'\/api\/admin\/early-access'/);
});

test('activating and stopping a subscription both go through the supervisor route', () => {
  assert.match(page, /action:'activate',days:days/);
  assert.match(page, /const action=item\.active\?'deactivate':'activate'/);
  assert.match(page, /loadMembers\(\);loadEarly\(\)/);
});

test('لوحة أسئلة المساعد: تبويب ولوحة وفلتران ومسار القراءة', () => {
  assert.match(page, /data-tab="assistant">أسئلة المساعد</);
  assert.match(page, /id="assistantPanel" data-tabpanel="assistant" hidden/);
  for (const id of ['assistantFilterAll', 'assistantFilterSearch', 'assistantFilterNotFound', 'assistantList', 'assistantStatus']) {
    assert.ok(page.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  assert.match(page, /\/api\/admin\/assistant\/questions\?limit=50&filter=/);
  assert.match(page, /جاوب بالبحث بس/);
  assert.match(page, /اللي مردّش/);
});
