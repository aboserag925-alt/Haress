'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { EGYPT, WORLD, byId, labelOf } = require(path.join(__dirname, 'prayer-places.js'));
const { CAIRO } = require(path.join(__dirname, 'visitor-location.js'));

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const worker = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');

function validTimeZone(zone) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; }
  catch (error) { return false; }
}

test('قائمة محافظات مصر فيها الـ٢٧ محافظة بمنطقتها الزمنية', () => {
  assert.equal(EGYPT.length, 27);
  for (const place of EGYPT) {
    assert.equal(place.timezone, 'Africa/Cairo', place.id);
    assert.ok(place.name && place.name.trim().length > 1, 'each governorate needs an Arabic name');
    assert.ok(place.latitude > 22 && place.latitude < 32, place.id + ' latitude must fall inside Egypt');
    assert.ok(place.longitude > 24 && place.longitude < 37, place.id + ' longitude must fall inside Egypt');
  }
  for (const id of ['cairo', 'alexandria', 'giza', 'aswan', 'luxor', 'matrouh', 'red-sea', 'new-valley', 'south-sinai', 'north-sinai']) {
    assert.ok(byId(id), 'missing governorate: ' + id);
  }
});

test('المدن اللي بره مصر لها إحداثيات ومناطق زمنية صالحة', () => {
  assert.ok(WORLD.length >= 10, 'a short list of major cities outside Egypt');
  for (const place of WORLD) {
    assert.ok(place.country, place.id + ' needs a country label');
    assert.ok(place.latitude >= -90 && place.latitude <= 90, place.id + ' latitude out of range');
    assert.ok(place.longitude >= -180 && place.longitude <= 180, place.id + ' longitude out of range');
    assert.equal(validTimeZone(place.timezone), true, place.id + ' has an unknown time zone: ' + place.timezone);
  }
  assert.equal(byId('makkah').timezone, 'Asia/Riyadh');
  assert.equal(byId('jerusalem').timezone, 'Asia/Jerusalem');
});

test('المعرّفات فريدة والبحث بيرجع المكان الصح أو لا شيء', () => {
  const ids = EGYPT.concat(WORLD).map((place) => place.id);
  assert.equal(new Set(ids).size, ids.length, 'place ids must be unique');
  for (const unknown of [null, undefined, '', 'atlantis', 'CAIRO', 42, {}]) {
    assert.equal(byId(unknown), null);
  }
  const cairo = byId('cairo');
  assert.equal(cairo.latitude, CAIRO.latitude);
  assert.equal(cairo.longitude, CAIRO.longitude);
  assert.equal(cairo.timezone, CAIRO.timezone);
});

test('اسم المكان بيتعرض مع البلد للمدن اللي بره مصر بس', () => {
  assert.equal(labelOf(byId('aswan')), 'أسوان');
  assert.equal(labelOf(byId('doha')), 'الدوحة، قطر');
  assert.equal(labelOf(null), '');
});

test('الصفحة بتعرض اختيار المدينة جوه إعدادات الصلاة وبتحمّل قائمته', () => {
  assert.match(html, /<select id="cityChoice">/);
  assert.match(html, /for="cityChoice"/);
  assert.match(html, /<script defer src="\/v3\/prayer-places\.js\?v=[\w-]+"><\/script>/);
  assert.ok(html.indexOf('/v3/prayer-places.js') < html.indexOf('/v3/v3-runtime.js'), 'the place list must load before the runtime');
  const settings = html.slice(html.indexOf('الموقع اليدوي وطريقة الحساب'), html.indexOf('prayerNotice'));
  assert.ok(settings.includes('id="cityChoice"'), 'the city picker belongs to the prayer settings block');
  assert.ok(settings.includes('id="autoLocationBtn"'), 'the automatic option stays in the same block');
});

test('الاختيار بيتحفظ محليًا ويغلب المكان التلقائي زي الموقع اليدوي', () => {
  assert.match(runtime, /var LOCATION_PLACE_KEY = 'ahl-athar-location-place';/);
  assert.match(runtime, /function chooseCity\(id\)/);
  assert.match(runtime, /function fillCityChoices\(\)/);
  assert.match(runtime, /addGroup\('محافظات مصر', places\.EGYPT\)/);
  assert.match(runtime, /addGroup\('مدن خارج مصر', places\.WORLD\)/);
  const choose = runtime.slice(runtime.indexOf('function chooseCity'), runtime.indexOf('function locate'));
  assert.match(choose, /markManualLocation\(\)/, 'a chosen city must beat the automatic location');
  assert.match(choose, /store\('ahl-athar-latitude'/, 'the city must store its latitude locally');
  assert.match(choose, /store\('ahl-athar-longitude'/, 'the city must store its longitude locally');
  assert.match(choose, /setTimezone\(place\.timezone/, 'prayer times must follow the chosen city time zone');
  assert.match(choose, /updatePrayerTimes\(\); updateQibla\(\);/, 'choosing a city must refresh times and qibla');
});

test('«استخدام الموقع التلقائي» بيمسح اختيار المدينة وبيرجّع التلقائي', () => {
  const auto = runtime.slice(runtime.indexOf('function useAutoLocation'), runtime.indexOf('function methodName'));
  assert.match(auto, /store\(LOCATION_SOURCE_KEY, 'auto'\)/);
  assert.match(auto, /resetCityChoice\(\)/);
  assert.match(auto, /clearStore\('ahl-athar-latitude'\)/);
  assert.match(auto, /detectAutoLocation\(\)/);
});

test('اختيار المدينة بيرجع بعد إعادة تحميل الصفحة، والاختيار اليدوي بيمسحه', () => {
  assert.match(runtime, /prayerPlaces\(\)\.byId\(readStore\(LOCATION_PLACE_KEY\)\)/, 'the saved city must be restored on load');
  const save = runtime.slice(runtime.indexOf('function saveLocation'), runtime.indexOf('function chooseCity'));
  assert.match(save, /resetCityChoice\(\)/, 'typing coordinates by hand replaces a saved city');
  const locate = runtime.slice(runtime.indexOf('function locate'), runtime.indexOf('function updateQibla'));
  assert.match(locate, /resetCityChoice\(\)/, 'using the device location replaces a saved city');
});

test('القائمة متاحة بدون اتصال زي باقي ملفات الصفحة', () => {
  assert.ok(worker.includes("'/v3/prayer-places.js?v=20261212-places1'"), 'the service worker shell must cache the place list');
});
