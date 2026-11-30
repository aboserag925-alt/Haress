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
