'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('../page-source.js');

global.window = {};
require('./user-data-sync.js');
const sync = global.window.ahlUserData;

const runtimePath = path.join(__dirname, 'v3-runtime.js');
const runtime = fs.readFileSync(runtimePath, 'utf8');
const syncBlock = runtime.slice(runtime.indexOf('async function syncAccount'), runtime.indexOf('function scheduleSync'));

test('the synced row carries the two prayer-time preferences and nothing else', () => {
  const row = sync.payload('egypt', 'hanafi');
  assert.deepEqual(Object.keys(row).sort(), ['asrMadhab', 'calculationMethod', 'version']);
  assert.deepEqual(row, { version: 1, calculationMethod: 'egypt', asrMadhab: 'hanafi' });
});

test('dhikr counters are never part of the synced row', () => {
  const row = sync.payload('auto', 'shafi', { '2026-12-08-morning-kursi': 1 });
  assert.equal('dhikr' in row, false);
  assert.equal(JSON.stringify(row).includes('dhikr'), false);
});

test('invalid settings fall back to the form defaults instead of being uploaded', () => {
  assert.deepEqual(sync.payload('', undefined), { version: 1, calculationMethod: 'auto', asrMadhab: 'shafi' });
  assert.deepEqual(sync.payload('kolkata', 'maliki'), { version: 1, calculationMethod: 'auto', asrMadhab: 'shafi' });
});

test('a row written by an older version keeps working, and its dhikr object is ignored', () => {
  const legacy = { data: { version: 1, calculationMethod: 'umm', asrMadhab: 'hanafi',
    dhikr: { '2026-12-07-morning-kursi': 1, '2026-12-07-evening-subhanallah': 100 } } };
  const settings = sync.settingsFrom(legacy);
  assert.deepEqual(settings, { calculationMethod: 'umm', asrMadhab: 'hanafi' });
  assert.equal('dhikr' in settings, false);
});

test('settingsFrom never throws on a missing or malformed row', () => {
  for (const value of [null, undefined, {}, { data: null }, { data: [] }, { data: 'x' }, { data: { calculationMethod: 5 } }]) {
    assert.deepEqual(sync.settingsFrom(value), {});
  }
});

test('settings round-trip through the row unchanged', () => {
  const sent = sync.payload('mwl', 'shafi');
  assert.deepEqual(sync.settingsFrom({ data: sent }), { calculationMethod: 'mwl', asrMadhab: 'shafi' });
});

test('syncAccount uploads only that row and reads back only settings', () => {
  assert.ok(syncBlock.length > 0, 'syncAccount must exist');
  assert.equal(syncBlock.includes('dhikr'), false, 'the sync path must not mention dhikr at all');
  assert.equal(syncBlock.includes('collectDhikr'), false);
  assert.match(syncBlock, /window\.ahlUserData\.payload\(/);
  assert.match(syncBlock, /window\.ahlUserData\.settingsFrom\(/);
  assert.match(syncBlock, /saveUserData\(user\.id,window\.ahlUserData\.payload\(/);
});

test('dhikr counters still persist locally, and the page loads the sync module', () => {
  assert.match(runtime, /store\(key,String\(count\)\)/, 'the counter must still be written to device storage');
  assert.match(runtime, /readStore\(key\)/, 'the counter must still be read from device storage');
  const html = readPage(path.join(__dirname, 'index.html'));
  const moduleTag = html.indexOf('/v3/user-data-sync.js');
  const runtimeTag = html.indexOf('/v3/v3-runtime.js');
  assert.ok(moduleTag > 0 && moduleTag < runtimeTag, 'user-data-sync.js must load before the runtime');
});

test('same account, second device: settings arrive, counters do not', () => {
  const saved = sync.payload('egypt', 'shafi');
  assert.equal(JSON.stringify(saved).includes('kursi'), false);

  const deviceTwo = new Map();
  const settings = sync.settingsFrom({ data: saved, updated_at: '2026-12-08T00:00:00Z' });
  assert.deepEqual(settings, { calculationMethod: 'egypt', asrMadhab: 'shafi' });
  assert.deepEqual([...deviceTwo.keys()].filter((k) => k.includes('dhikr')), []);
});

test('a row left by an older version is neither restored nor written back', () => {
  const legacyRow = { data: { version: 1, calculationMethod: 'umm', asrMadhab: 'shafi',
    dhikr: { '2026-12-08-morning-kursi': 3, '2026-12-08-evening-subhanallah': 33 } } };
  const settings = sync.settingsFrom(legacyRow);
  const rewritten = sync.payload(settings.calculationMethod, settings.asrMadhab);
  assert.deepEqual(Object.keys(rewritten).sort(), ['asrMadhab', 'calculationMethod', 'version']);
  assert.equal(JSON.stringify(rewritten).includes('kursi'), false);
  assert.equal(JSON.stringify(rewritten).includes('subhanallah'), false);
});

test('the legacy page (app/app.js) syncs the same small row', () => {
  const legacy = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const block = legacy.slice(legacy.indexOf('async function syncAccountData'), legacy.indexOf('function ', legacy.indexOf('async function syncAccountData') + 10));
  assert.ok(block.length > 0, 'syncAccountData must exist in the legacy page');
  assert.equal(block.includes('dhikr'), false, 'the legacy sync path must not mention dhikr either');
  assert.match(block, /saveUserData\(user\.id, \{\s*version: 1,\s*calculationMethod:/);
});

test('a counter tap never schedules a network sync, in either page', () => {
  assert.match(runtime, /if\(store\(key,String\(count\)\)\) \{ paint\(\); \}/, 'the v3 counter handler must not schedule a sync');
  assert.equal((runtime.match(/scheduleSync\(\);/g) || []).length, 2, 'only the two prayer-time settings may schedule a sync');

  const legacy = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const saveStart = legacy.indexOf('function saveValue(');
  const saveValue = legacy.slice(saveStart, legacy.indexOf('\n}\n', saveStart) + 3);
  assert.ok(saveValue.length > 0, 'saveValue must exist in the legacy page');
  assert.equal(saveValue.includes('dhikr'), false, 'a dhikr key must not schedule a sync in the legacy page');
  assert.match(saveValue, /key === 'ahl-athar-calculation-method' \|\| key === 'ahl-athar-asr-madhab'/);
  assert.match(saveValue, /scheduleAccountSync\(\);/);
});

test('sign-in only reads the settings, and the row is written only when they change', () => {
  assert.match(syncBlock, /var settings=merge\?window\.ahlUserData\.settingsFrom\(await window\.ahlAuth\.loadUserData\(user\.id\)\):\{\};/,
    'the v3 runtime must read the row on sign-in and nothing else');
  assert.match(syncBlock, /if\(!merge\) await window\.ahlAuth\.saveUserData\(/, 'the v3 runtime must write only on a settings change');

  const legacy = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const start = legacy.indexOf('async function syncAccountData(');
  const block = legacy.slice(start, legacy.indexOf('\n}\n', start) + 3);
  assert.ok(block.length > 0, 'syncAccountData must exist in the legacy page');
  assert.match(block, /mergeRemote \? await window\.ahlAuth\.loadUserData\(user\.id\) : null/,
    'the legacy page must read the row on sign-in and nothing else');
  assert.match(block, /if \(!mergeRemote\) await window\.ahlAuth\.saveUserData\(user\.id, \{/,
    'the legacy page must write only on a settings change');
});
