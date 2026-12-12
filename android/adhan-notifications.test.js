'use strict';

// Guards the adhan notification setup: the app only plays the full recording when
// these pieces stay in place.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const androidRoot = __dirname;
const mainRoot = path.join(androidRoot, 'app', 'src', 'main');
const manifest = fs.readFileSync(path.join(mainRoot, 'AndroidManifest.xml'), 'utf8');
const strings = fs.readFileSync(path.join(mainRoot, 'res', 'values', 'strings.xml'), 'utf8');
const appGradle = fs.readFileSync(path.join(androidRoot, 'app', 'build.gradle'), 'utf8');
const javaRoot = path.join(mainRoot, 'java', 'com', 'horass96', 'haress');

test('manifest declares push and the adhan notification pieces', function () {
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(manifest, /android:name="\.HaressApplication"/);
  assert.match(manifest, /android:name="\.AdhanMessagingService"[\s\S]*?com\.google\.firebase\.MESSAGING_EVENT/);
  assert.match(manifest, /android:name="\.AdhanSettingsActivity"[\s\S]*?android:scheme="haress"[\s\S]*?android:host="adhan"/);
  assert.match(manifest, /default_notification_channel_id[\s\S]*?haress_updates/);
  assert.match(manifest, /android:name="android\.app\.shortcuts"/);
});

test('the adhan sound ships with the app', function () {
  const sound = path.join(mainRoot, 'res', 'raw', 'adhan.mp3');
  assert.ok(fs.existsSync(sound), 'res/raw/adhan.mp3 is missing');
  assert.ok(fs.statSync(sound).size > 200 * 1024, 'the adhan recording looks truncated');
});

test('gradle adds Firebase Messaging only when the config file exists', function () {
  assert.match(appGradle, /com\.google\.firebase:firebase-messaging:/);
  assert.match(appGradle, /if \(file\('google-services\.json'\)\.exists\(\)\)/);
  assert.match(appGradle, /apply plugin: 'com\.google\.gms\.google-services'/);
});

test('the adhan channel uses the bundled recording on the alarm stream', function () {
  const notifications = fs.readFileSync(path.join(javaRoot, 'AdhanNotifications.java'), 'utf8');
  assert.match(notifications, /CHANNEL_ADHAN = "adhan_v1"/);
  assert.match(notifications, /R\.raw\.adhan/);
  assert.match(notifications, /AudioAttributes\.USAGE_ALARM/);
  assert.match(notifications, /IMPORTANCE_HIGH/);
});

test('the adhan screen and topic live in one place', function () {
  const subscription = fs.readFileSync(path.join(javaRoot, 'AdhanSubscription.java'), 'utf8');
  assert.match(subscription, /TOPIC = "adhan"/);
  assert.match(subscription, /subscribeToTopic/);
  assert.match(subscription, /unsubscribeFromTopic/);
  assert.ok(fs.existsSync(path.join(javaRoot, 'AdhanSettingsActivity.java')));
});

test('in-app adhan text never mentions a subscription or a price', function () {
  assert.doesNotMatch(strings, /اشتراك|اشترك|سعر|دفع|شراء|subscription|payment/i);
});
