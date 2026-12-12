'use strict';

// Guards the local adhan scheduling: the app computes the five prayer times on the
// device and arms an alarm for each one, with no push service involved.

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
const read = (name) => fs.readFileSync(path.join(javaRoot, name), 'utf8');

test('manifest declares the local alarm pieces and no push service', function () {
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(manifest, /android\.permission\.RECEIVE_BOOT_COMPLETED/);
  assert.match(manifest, /android\.permission\.SCHEDULE_EXACT_ALARM/);
  assert.match(manifest, /android:name="\.HaressApplication"/);
  assert.match(manifest, /android:name="\.AdhanAlarmReceiver"/);
  assert.match(manifest, /android:name="\.AdhanBootReceiver"[\s\S]*?android\.intent\.action\.BOOT_COMPLETED/);
  assert.match(manifest, /android:name="\.AdhanSettingsActivity"[\s\S]*?android:scheme="haress"[\s\S]*?android:host="adhan"/);
  assert.match(manifest, /android:name="android\.app\.shortcuts"/);
  assert.doesNotMatch(manifest, /firebase|MESSAGING_EVENT|default_notification_channel_id/i);
});

test('the adhan sound ships with the app', function () {
  const sound = path.join(mainRoot, 'res', 'raw', 'adhan.mp3');
  assert.ok(fs.existsSync(sound), 'res/raw/adhan.mp3 is missing');
  assert.ok(fs.statSync(sound).size > 2 * 1024 * 1024, 'the adhan recording looks truncated');
});

test('gradle uses the Adhan calculation library and drops Firebase', function () {
  assert.match(appGradle, /com\.batoulapps\.adhan:adhan:/);
  assert.doesNotMatch(appGradle, /firebase/i);
  assert.doesNotMatch(appGradle, /google-services/i);
});

test('the adhan channel uses the bundled recording on the alarm stream', function () {
  const notifications = read('AdhanNotifications.java');
  assert.match(notifications, /CHANNEL_ADHAN = "adhan_v1"/);
  assert.match(notifications, /R\.raw\.adhan/);
  assert.match(notifications, /AudioAttributes\.USAGE_ALARM/);
  assert.match(notifications, /IMPORTANCE_HIGH/);
});

test('prayer times are computed with the same rules the site uses', function () {
  const times = read('AdhanTimes.java');
  assert.match(times, /CalculationMethod\.EGYPTIAN/);
  assert.match(times, /CalculationMethod\.UMM_AL_QURA/);
  assert.match(times, /CalculationMethod\.MUSLIM_WORLD_LEAGUE/);
  assert.match(times, /"Africa\/Cairo"/);
  assert.match(times, /Madhab\.HANAFI/);
  assert.match(times, /Madhab\.SHAFI/);
  const siteRuntime = fs.readFileSync(path.join(androidRoot, '..', 'app', 'v3', 'v3-runtime.js'), 'utf8');
  assert.match(siteRuntime, /Africa\/Cairo'\) return 'egypt'/);
  assert.ok(siteRuntime.includes('(Riyadh|Makkah|Kuwait|Qatar|Bahrain)'), 'site gulf timezone list changed');
  assert.ok(siteRuntime.includes("return 'umm'"), 'site Umm al-Qura rule changed');
});

test('the scheduler arms exact alarms and falls back when the permission is missing', function () {
  const scheduler = read('AdhanScheduler.java');
  assert.match(scheduler, /AlarmManager\.RTC_WAKEUP/);
  assert.match(scheduler, /setExactAndAllowWhileIdle/);
  assert.match(scheduler, /setAndAllowWhileIdle/);
  assert.match(scheduler, /canScheduleExactAlarms/);
  assert.match(scheduler, /ACTION_ADHAN/);
  assert.match(scheduler, /ACTION_RESCHEDULE/);
});

test('the schedule is rebuilt after boot, a clock change and every alarm', function () {
  const boot = read('AdhanBootReceiver.java');
  assert.match(boot, /ACTION_BOOT_COMPLETED/);
  assert.match(boot, /ACTION_MY_PACKAGE_REPLACED/);
  assert.match(boot, /AdhanScheduler\.schedule/);
  const alarm = read('AdhanAlarmReceiver.java');
  assert.match(alarm, /AdhanPlayerService\.play/);
  assert.match(alarm, /AdhanScheduler\.schedule/);
});

test('the adhan plays the whole recording from a foreground service on the alarm stream', function () {
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE/);
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_MEDIA_PLAYBACK/);
  assert.match(manifest, /android\.permission\.WAKE_LOCK/);
  assert.match(manifest, /android:name="\.AdhanPlayerService"[\s\S]*?android:foregroundServiceType="mediaPlayback"/);
  assert.match(manifest, /android:name="\.AdhanPlayerService"[\s\S]*?android:exported="false"/);

  const service = read('AdhanPlayerService.java');
  assert.match(service, /extends Service/);
  assert.match(service, /MediaPlayer/);
  assert.match(service, /AudioAttributes\.USAGE_ALARM/);
  assert.match(service, /R\.raw\.adhan/);
  assert.match(service, /FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK/);
  assert.match(service, /PARTIAL_WAKE_LOCK/);
  assert.match(service, /startForegroundService/);
  assert.match(service, /ACTION_STOP/);
  assert.match(service, /AdhanNotifications\.showAdhan/, 'the fallback to the channel sound is gone');
});

test('the playback notification is silent and carries a stop button', function () {
  const notifications = read('AdhanNotifications.java');
  assert.match(notifications, /CHANNEL_PLAYBACK = "adhan_playback"/);
  assert.match(notifications, /IMPORTANCE_LOW/);
  assert.match(notifications, /playback\.setSound\(null, null\)/);
  assert.match(notifications, /R\.string\.adhan_stop/);
  assert.match(strings, /name="adhan_stop"/);
  assert.match(strings, /name="adhan_volume_note"/);
});

test('the app asks for the notification and exact-alarm permissions', function () {
  const settings = read('AdhanSettingsActivity.java');
  assert.match(settings, /POST_NOTIFICATIONS/);
  assert.match(settings, /ACTION_REQUEST_SCHEDULE_EXACT_ALARM/);
  assert.match(settings, /AdhanSubscription\.apply/);
});

test('nothing is pushed to a server and no topic subscription is left', function () {
  for (const file of ['AdhanSubscription.java', 'HaressApplication.java', 'AdhanScheduler.java']) {
    assert.doesNotMatch(read(file), /firebase|subscribeToTopic|FirebaseMessaging/i);
  }
  assert.ok(!fs.existsSync(path.join(javaRoot, 'AdhanMessagingService.java')));
});

test('in-app adhan text never mentions a subscription or a price', function () {
  assert.doesNotMatch(strings, /اشتراك|اشترك|سعر|دفع|شراء|subscription|payment/i);
});
