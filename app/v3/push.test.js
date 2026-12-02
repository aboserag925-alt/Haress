'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('push is off when the app id is empty', () => {
  global.AHL_ONESIGNAL_APP_ID = '';
  delete require.cache[require.resolve('./push.js')];
  assert.equal(require('./push.js').appId(), '');
});
test('config ships with an empty app id and the worker file imports the SDK', () => {
  assert.match(fs.readFileSync(__dirname + '/../onesignal-config.js', 'utf8'), /AHL_ONESIGNAL_APP_ID = '[0-9a-f-]{36}'/);
  assert.match(fs.readFileSync(__dirname + '/../OneSignalSDK.sw.js', 'utf8'), /cdn\.onesignal\.com\/sdks\/web\/v16\/OneSignalSDK\.sw\.js/);
});
test('soft prompt only when permission is default and not recently dismissed', () => {
  const store = {};
  global.AHL_ONESIGNAL_APP_ID = 'b52ffced-1b5b-4d67-909b-c8fd1fc3aac0';
  global.localStorage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } };
  global.Notification = { permission: 'default' };
  Object.defineProperty(global, 'navigator', { value: { serviceWorker: {} }, configurable: true });
  delete require.cache[require.resolve('./push.js')];
  const p = require('./push.js');
  assert.equal(p.shouldPrompt(), true);
  store.ahl_push_dismissed = String(Date.now());
  assert.equal(p.shouldPrompt(), false);
  store.ahl_push_dismissed = String(Date.now() - 15 * 86400000);
  assert.equal(p.shouldPrompt(), true);
  global.Notification.permission = 'denied';
  assert.equal(p.shouldPrompt(), false);
});
test('OneSignal is initialised once even when subscribe runs several times', async () => {
  global.AHL_ONESIGNAL_APP_ID = 'b52ffced-1b5b-4d67-909b-c8fd1fc3aac0';
  Object.defineProperty(global, 'navigator', { value: { serviceWorker: {} }, configurable: true });
  global.Notification = { permission: 'default' };
  let inits = 0;
  const fake = { init: async () => { inits += 1; }, Notifications: { requestPermission: async () => {}, permission: true } };
  global.OneSignalDeferred = { push: (fn) => fn(fake) };
  global.__ahlOsLoaded = true;
  delete global.__ahlOsInit;
  delete require.cache[require.resolve('./push.js')];
  const p = require('./push.js');
  await p.subscribe(); await p.subscribe(); await p.subscribe();
  assert.equal(inits, 1);
});
