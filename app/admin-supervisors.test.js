'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');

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

test('the supervisor panel is only shown after the admin session check', () => {
  const sessionAt = page.indexOf("apiBase+'/api/admin/session'");
  const showAt = page.indexOf("$('supervisorPanel').hidden=false");
  assert.ok(sessionAt > 0 && showAt > sessionAt, 'the panel is revealed inside the verified-admin path');
});
