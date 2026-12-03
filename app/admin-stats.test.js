'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3', 'v3-runtime.js'), 'utf8');

test('the admin page carries the private visit panel and reads the admin stats route', () => {
  assert.match(page, /id="statsPanel"/);
  assert.match(page, /id="statToday"/);
  assert.match(page, /id="statYesterday"/);
  assert.match(page, /id="statWeek"/);
  assert.match(page, /id="statTotal"/);
  assert.match(page, /id="statsTopPages"/);
  assert.match(page, /id="statsTopItems"/);
  assert.match(page, /statsApi=apiBase\+'\/api\/admin\/stats'/);
});

test('the visit panel is only shown after the admin session check', () => {
  const sessionAt = page.indexOf("apiBase+'/api/admin/session'");
  const showAt = page.indexOf("$('statsPanel').hidden=false");
  assert.ok(sessionAt > 0 && showAt > sessionAt, 'the panel is revealed inside the verified-admin path');
});

test('the panel holds no key and no third-party tracker', () => {
  assert.doesNotMatch(page, /service_role/i);
  assert.doesNotMatch(page, /googletagmanager|google-analytics|gtag\(|plausible|umami|matomo|facebook\.net\/.*fbevents/i);
});

test('the public site counts a page view and an item open without cookies', () => {
  assert.match(runtime, /navigator\.sendBeacon\(api\('\/api\/track'\)/);
  assert.match(runtime, /credentials: 'omit'/);
  assert.match(runtime, /track\('page', location\.pathname/);
  assert.match(runtime, /track\('item',/);
  assert.doesNotMatch(runtime, /document\.cookie/);
});
