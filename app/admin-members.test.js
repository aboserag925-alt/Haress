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
  assert.match(page, /TABS=\['home','lectures','add','supervisors','members','audit','stats'\]/);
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
