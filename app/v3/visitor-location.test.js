'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { CAIRO, normalize, labelOf } = require(path.join(__dirname, 'visitor-location.js'));

const CAIRO_PAYLOAD = { city: 'Cairo', region: 'Cairo', country: 'EG', latitude: 30.0444, longitude: 31.2357, timezone: 'Africa/Cairo', source: 'cloudflare' };
const LONDON_PAYLOAD = { city: 'London', region: 'England', country: 'GB', latitude: 51.5085, longitude: -0.1257, timezone: 'Europe/London', source: 'cloudflare' };

test('الزائر في القاهرة بياخد إحداثيات القاهرة ومنطقتها الزمنية', () => {
  const place = normalize(CAIRO_PAYLOAD);
  assert.equal(place.resolved, true);
  assert.equal(place.latitude, 30.0444);
  assert.equal(place.longitude, 31.2357);
  assert.equal(place.timezone, 'Africa/Cairo');
  assert.match(place.label, /مصر/);
});

test('الزائر في لندن بياخد إحداثيات لندن مش القاهرة', () => {
  const place = normalize(LONDON_PAYLOAD);
  assert.equal(place.resolved, true);
  assert.equal(place.latitude, 51.5085);
  assert.equal(place.longitude, -0.1257);
  assert.equal(place.timezone, 'Europe/London');
  assert.notEqual(place.latitude, CAIRO.latitude);
  assert.match(place.label, /المملكة المتحدة/);
});

test('رد فاضي أو ناقص بيرجع القاهرة بدل ما الصفحة تفضل فاضية', () => {
  for (const payload of [null, undefined, {}, { latitude: 51.5 }, { source: 'fallback' }]) {
    const place = normalize(payload);
    assert.equal(place.resolved, false);
    assert.equal(place.latitude, CAIRO.latitude);
    assert.equal(place.longitude, CAIRO.longitude);
    assert.equal(place.timezone, 'Africa/Cairo');
    assert.equal(place.label, 'القاهرة');
  }
});

test('إحداثيات غلط أو صفر أو بره النطاق بترجع القاهرة', () => {
  for (const payload of [
    { ...CAIRO_PAYLOAD, latitude: '0.0000', longitude: '0.0000' },
    { ...CAIRO_PAYLOAD, latitude: 91 },
    { ...CAIRO_PAYLOAD, longitude: -181 },
    { ...CAIRO_PAYLOAD, latitude: 'abc' }
  ]) {
    assert.equal(normalize(payload).resolved, false, JSON.stringify(payload));
  }
});

test('مكان بدون مدينة أو دولة لسه بيدي إحداثيات صالحة', () => {
  const place = normalize({ latitude: 51.5085, longitude: -0.1257, timezone: 'Europe/London', source: 'cloudflare' });
  assert.equal(place.resolved, true);
  assert.equal(place.label, '');
});

test('اسم الدولة بيتكتب بالعربي', () => {
  assert.equal(labelOf('Cairo', 'EG'), 'Cairo، مصر');
  assert.equal(labelOf('', 'SA'), 'المملكة العربية السعودية');
  assert.equal(labelOf('', ''), '');
});
