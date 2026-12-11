'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('./page-source');

const page = readPage(path.join(__dirname, 'admin.html'));

test('the admin page carries the supervisor panel and talks to the admin API', () => {
  assert.match(page, /id="supervisorPanel"/);
  assert.match(page, /id="supervisorList"/);
  assert.match(page, /id="supervisorEmail"/);
  assert.match(page, /supervisorsApi=apiBase\+'\/api\/admin\/supervisors'/);
  assert.match(page, /method:'DELETE'/);
  assert.match(page, /method:'POST'/);
});

test('the page cannot remove the last supervisor and never holds a service key', () => {
  assert.match(page, /remove\.disabled=items\.length<=1/);
  assert.doesNotMatch(page, /service_role/i);
  assert.doesNotMatch(page, /SUPABASE_SERVICE/i);
});

test('only the owner sees the add form and the remove buttons', () => {
  assert.match(page, /id="supervisorNote"/);
  assert.match(page, /function renderSupervisors\(items,me,canManage\)\{[^}]*\$\('supervisorForm'\)\.hidden=!canManage/);
  assert.match(page, /result\.canManage===true/);
  assert.match(page, /if\(canManage\)\{const remove=document\.createElement\('button'\)/);
  assert.match(page, /القائمة للعرض فقط/);
});

test('the supervisor panel is only shown after the admin session check', () => {
  const sessionAt = page.indexOf("apiBase+'/api/admin/session'");
  const showAt = page.indexOf("$('supervisorPanel').hidden=false");
  assert.ok(sessionAt > 0 && showAt > sessionAt, 'the panel is revealed inside the verified-admin path');
});
