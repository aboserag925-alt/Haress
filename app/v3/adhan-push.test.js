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

test('الإيقاف لا يمسح علامة الجهاز لو الخادم ما استجابش، ويمسحها لو استجاب', async () => {
  const realTimeout = global.setTimeout;
  global.setTimeout = (fn) => { fn(); return 0; };
  try {
    const store = withStore({ 'ahl-athar-adhan-push': '1' });
    global.ahlPush = { subscribe: async () => true, subscriptionId: async () => '0f0d3a4e-6b1c' };
    global.fetch = async () => new Response('{"error":"x"}', { status: 500 });
    const failing = freshModule('./adhan-push.js');
    assert.equal(await failing.disable(), false);
    assert.equal(store['ahl-athar-adhan-push'], '1', 'العلامة باقية عشان التنبيه يتحاول يتوقف تاني');
    global.fetch = async () => new Response('{"ok":true}', { status: 200 });
    const working = freshModule('./adhan-push.js');
    assert.equal(await working.disable(), true);
    assert.equal(store['ahl-athar-adhan-push'], undefined);
  } finally {
    global.setTimeout = realTimeout;
    delete global.ahlPush;
    delete global.fetch;
  }
});

test('وقت الأذان: الصلاة المستحقة تُكتشف في دقيقتها فقط', () => {
  const adhan = require('adhan');
  global.adhan = adhan;
  withStore({ 'ahl-athar-latitude': '30.04', 'ahl-athar-longitude': '31.24' });
  const audio = freshModule('./adhan-audio.js');
  const params = adhan.CalculationMethod.MuslimWorldLeague();
  params.madhab = adhan.Madhab.Shafi;
  const times = new adhan.PrayerTimes(new adhan.Coordinates(30.04, 31.24), new Date('2026-12-12T12:00:00Z'), params);
  const maghrib = times.timeForPrayer(adhan.Prayer.Maghrib).getTime();
  const due = audio.prayerJustDue(maghrib + 10 * 1000);
  assert.ok(due && due.key === 'maghrib');
  assert.equal(audio.prayerJustDue(maghrib - 5 * 60 * 1000), null);
  delete global.adhan;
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
  for (const id of ['adhanPushToggle', 'adhanPushStatus', 'adhanPushOffAll', 'adhanReciterMinshawi', 'adhanReciterCustom', 'adhanSample', 'adhanPlayNow', 'adhanAudio']) {
    assert.match(html, new RegExp('id="' + id + '"'), id + ' in index.html');
  }
  assert.match(html, /يشتغل التنبيه بعد إضافة الموقع إلى الشاشة الرئيسية/);
  // الصوت إعداد للأذان، لا مشغّل للاستماع: عنصر الصوت مخفي وبلا أزرار تحكّم.
  const adhanAudioTag = (html.match(/<audio[^>]*id="adhanAudio"[^>]*>/) || [''])[0];
  assert.ok(adhanAudioTag, 'adhanAudio element exists');
  assert.equal(/\bcontrols\b/.test(adhanAudioTag), false, 'no visible player controls');
  assert.match(adhanAudioTag, /\bhidden\b/);
  assert.match(html, /اسمع عينة/);
  assert.match(html, /اضغط لتشغيل الأذان/);
  assert.match(html, /شغّل تنبيه الأذان ليوصلك والموقع مقفول/);
  assert.doesNotMatch(html, /وصّلني تنبيه الأذان/);
  assert.match(html, /«اسمع عينة» لتجربة الصوت عند الاختيار فقط/);
  for (const ref of ['/v3/adhan-audio.js?v=20261212-adhanpush2', '/v3/adhan-push.js?v=20261212-adhanpush3']) {
    assert.ok(html.includes(ref), ref + ' in index.html');
    assert.ok(sw.includes(ref), ref + ' in sw.js');
  }
  // تنسيقات الكارت بتدخل في حزمة site.css زي بقية ملفات v3.
  const siteCss = fs.readFileSync(path.join(root, 'site.css'), 'utf8');
  assert.match(siteCss, /\.adhan-reciter/);
  assert.match(siteCss, /\[data-haress-app="true"\] #adhanPushToggle/);
  const cssSources = fs.readFileSync(path.join(root, '..', '..', 'scripts', 'build', 'build-v3-css.mjs'), 'utf8');
  assert.match(cssSources, /'adhan\.css'/);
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
