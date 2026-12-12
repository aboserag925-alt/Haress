'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;

function freshModule(file) {
  delete require.cache[require.resolve(file)];
  return require(file);
}

function withStore(store) {
  global.localStorage = {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: (key) => { delete store[key]; }
  };
  return store;
}

test('لا اشتراك بلا موقع محفوظ: التنبيه يحتاج إحداثيات يحسب عليها', () => {
  withStore({});
  const module = freshModule('./adhan-push.js');
  assert.equal(module.settings(), null);
  assert.equal(module.isOn(), false);
});

test('إعدادات الاشتراك تُقرأ من إعدادات المواقيت نفسها وتُقرَّب', () => {
  withStore({
    'ahl-athar-latitude': '30.0444321',
    'ahl-athar-longitude': '31.2357111',
    'ahl-athar-calculation-method': 'egypt',
    'ahl-athar-asr-madhab': 'hanafi'
  });
  const module = freshModule('./adhan-push.js');
  const place = module.settings();
  assert.equal(place.latitude, 30.04);
  assert.equal(place.longitude, 31.24);
  assert.equal(place.method, 'egypt');
  assert.equal(place.madhab, 'hanafi');
  assert.ok(place.timezone.length > 2);
  const payload = module.buildPayload('0f0d3a4e-6b1c', place);
  assert.equal(payload.subscriptionId, '0f0d3a4e-6b1c');
  assert.equal(payload.latitude, 30.04);
});

test('قيم محفوظة غريبة لا تتحول إلى اشتراك بموقع خطأ', () => {
  withStore({ 'ahl-athar-latitude': 'abc', 'ahl-athar-longitude': '31.2' });
  const module = freshModule('./adhan-push.js');
  assert.equal(module.settings(), null);
  withStore({ 'ahl-athar-latitude': '120', 'ahl-athar-longitude': '31.2' });
  assert.equal(module.settings(), null);
});

test('علامة «التنبيه مفعّل» تُقرأ من الجهاز', () => {
  withStore({ 'ahl-athar-adhan-push': '1' });
  assert.equal(freshModule('./adhan-push.js').isOn(), true);
});

test('صوت الأذان: المنشاوي مرفق مع الموقع، والرابط الآخر يُقرأ من الجهاز', () => {
  withStore({ 'ahl-athar-adhan-url': 'https://example.com/adhan.mp3' });
  const audio = freshModule('./adhan-audio.js');
  assert.equal(audio.sourceFor('minshawi'), '/audio/adhan-minshawi.mp3');
  assert.equal(audio.sourceFor('custom'), 'https://example.com/adhan.mp3');
  const file = path.join(root, '..', 'audio', 'adhan-minshawi.mp3');
  const stat = fs.statSync(file);
  assert.ok(stat.size > 1000000, 'التسجيل موجود وبحجم معقول');
  const head = fs.readFileSync(file).subarray(0, 3).toString('latin1');
  assert.equal(head, 'ID3', 'ملف MP3 صالح');
});

test('الصفحة توصّل المفتاح واختيار الصوت والملفات المطلوبة', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  for (const id of ['adhanPushToggle', 'adhanPushStatus', 'adhanPushOffAll', 'adhanReciterMinshawi', 'adhanReciterCustom']) {
    assert.match(html, new RegExp('id="' + id + '"'), id + ' in index.html');
  }
  assert.match(html, /يشتغل التنبيه بعد إضافة الموقع إلى الشاشة الرئيسية/);
  for (const ref of ['/v3/adhan-audio.js?v=20261212-adhanpush1', '/v3/adhan-push.js?v=20261212-adhanpush1', '/v3/adhan.css?v=20261212-adhanpush1']) {
    assert.ok(html.includes(ref), ref + ' in index.html');
    assert.ok(sw.includes(ref), ref + ' in sw.js');
  }
});

test('صفحة الخصوصية تشرح ما يُخزَّن في تنبيه الأذان وحذفه عند الإيقاف', () => {
  const privacy = fs.readFileSync(path.join(root, 'privacy.html'), 'utf8');
  assert.match(privacy, /تنبيه الأذان/);
  assert.match(privacy, /تُحذف هذه البيانات من الخادم في اللحظة التي توقف فيها تنبيه الأذان/);
  assert.match(privacy, /Adhan alert/);
  assert.match(privacy, /deleted from the server the moment it is turned off/);
});

test('push.js يشارك اشتراك OneSignal نفسه بدل تحميل SDK ثانٍ', () => {
  const push = fs.readFileSync(path.join(root, 'push.js'), 'utf8');
  assert.match(push, /root\.ahlPush = \{/);
  assert.match(push, /function subscriptionId\(\)/);
  assert.match(push, /PushSubscription\.optOut\(\)/);
});
