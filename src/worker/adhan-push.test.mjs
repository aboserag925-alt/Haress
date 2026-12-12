// تنبيه الأذان على الخادم: التحقق من الاشتراك، حساب الصلاة المستحقة لكل مشترك بمنطقته
// الزمنية، تجميع الإرسال في رسالة واحدة لكل (صلاة + دقيقة)، ومنع التكرار. بلا شبكة.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CalculationMethod, Coordinates, Madhab, Prayer, PrayerTimes } from 'adhan';
import {
  SUBSCRIBE_PATH,
  UNSUBSCRIBE_PATH,
  PRAYER_LABELS,
  adhanRoute,
  duePrayers,
  methodFor,
  pushBody,
  roundCoordinate,
  runAdhanPush,
  sanitizeId,
  sanitizeSubscription,
  validTimezone
} from './adhan-push.js';

const CAIRO = { latitude: 30.04, longitude: 31.24, timezone: 'Africa/Cairo', method: 'auto', madhab: 'shafi' };

function egyptianTimes(date = new Date('2026-12-12T12:00:00Z')) {
  const params = CalculationMethod.Egyptian();
  params.madhab = Madhab.Shafi;
  return new PrayerTimes(new Coordinates(CAIRO.latitude, CAIRO.longitude), date, params);
}

function fakeStore(snapshot) {
  const calls = [];
  const binding = {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
        if (String(url).endsWith('/due')) return new Response(JSON.stringify(snapshot), { status: 200 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
    })
  };
  return { binding, calls };
}

test('الاشتراك: معرّف صالح وإحداثيات مقرّبة ومنطقة زمنية معروفة', () => {
  const clean = sanitizeSubscription({
    subscriptionId: '0f0d3a4e-6b1c-4f3d-9a3e-2b7c9d1e5f60',
    latitude: 30.0444321,
    longitude: 31.2357111,
    timezone: 'Africa/Cairo',
    method: 'egypt',
    madhab: 'hanafi'
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.value.latitude, 30.04);
  assert.equal(clean.value.longitude, 31.24);
  assert.equal(clean.value.method, 'egypt');
  assert.equal(clean.value.madhab, 'hanafi');
  assert.equal(roundCoordinate(-0.123456), -0.12);
});

test('الاشتراك: يرفض المعرّف الناقص والإحداثيات الخارجة والمنطقة الزمنية المجهولة', () => {
  assert.equal(sanitizeSubscription({ subscriptionId: 'x', latitude: 1, longitude: 1, timezone: 'Africa/Cairo' }).ok, false);
  assert.equal(sanitizeSubscription({ subscriptionId: 'abcdefgh-1', latitude: 91, longitude: 1, timezone: 'Africa/Cairo' }).ok, false);
  assert.equal(sanitizeSubscription({ subscriptionId: 'abcdefgh-1', latitude: 1, longitude: -181, timezone: 'Africa/Cairo' }).ok, false);
  assert.equal(sanitizeSubscription({ subscriptionId: 'abcdefgh-1', latitude: 1, longitude: 1, timezone: 'Mars/Olympus' }).ok, false);
  assert.equal(sanitizeSubscription({ subscriptionId: 'abcdefgh-1', latitude: 1, longitude: 1, timezone: '<script>' }).ok, false);
  assert.equal(validTimezone('UTC'), true);
  assert.equal(validTimezone('Africa/Cairo'), true);
  assert.equal(sanitizeId({ subscriptionId: '0f0d3a4e-6b1c' }), '0f0d3a4e-6b1c');
  assert.equal(sanitizeId({ subscriptionId: '' }), '');
});

test('طريقة الحساب التلقائية تتبع المنطقة الزمنية مثل الصفحة', () => {
  assert.equal(methodFor('auto', 'Africa/Cairo'), 'egypt');
  assert.equal(methodFor('auto', 'Asia/Riyadh'), 'umm');
  assert.equal(methodFor('auto', 'Europe/London'), 'mwl');
  assert.equal(methodFor('mwl', 'Africa/Cairo'), 'mwl');
});

test('الصلاة المستحقة تُحسب بوقت المشترك المحلي وتُمنع مرتين', () => {
  const maghrib = egyptianTimes().timeForPrayer(Prayer.Maghrib).getTime();
  const subscriber = { id: 'sub-1', ...CAIRO };
  const due = duePrayers(subscriber, maghrib + 30 * 1000);
  assert.equal(due.length, 1);
  assert.equal(due[0].name, 'maghrib');
  assert.equal(due[0].key, 'sub-1|maghrib|2026-12-12');
  assert.equal(duePrayers(subscriber, maghrib + 5 * 60 * 1000).length, 0);
  assert.equal(duePrayers(subscriber, maghrib - 5 * 60 * 1000).length, 0);
});

test('مشترك في لندن يأخذ وقته هو لا وقت القاهرة', () => {
  const london = { id: 'sub-2', latitude: 51.51, longitude: -0.13, timezone: 'Europe/London', method: 'auto', madhab: 'shafi' };
  const params = CalculationMethod.MuslimWorldLeague();
  params.madhab = Madhab.Shafi;
  const times = new PrayerTimes(new Coordinates(51.51, -0.13), new Date('2026-12-12T12:00:00Z'), params);
  const isha = times.timeForPrayer(Prayer.Isha).getTime();
  const due = duePrayers(london, isha + 10000);
  assert.equal(due.length, 1);
  assert.equal(due[0].name, 'isha');
});

test('الإرسال: رسالة واحدة لكل صلاة في الدقيقة نفسها، وبعدها يُسجَّل «تم»', async () => {
  const maghrib = egyptianTimes().timeForPrayer(Prayer.Maghrib).getTime();
  const now = maghrib + 20000;
  const { binding, calls } = fakeStore({
    subscribers: [
      { id: 'sub-a', ...CAIRO },
      { id: 'sub-b', ...CAIRO }
    ],
    sent: []
  });
  const requests = [];
  const result = await runAdhanPush(
    { ADHAN_PUSH: binding, ONESIGNAL_APP_ID: 'app-1', ONESIGNAL_REST_API_KEY: 'secret-1' },
    async (url, init) => { requests.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers }); return new Response('{}', { status: 200 }); },
    now
  );
  assert.equal(result.sent, 2);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://api.onesignal.com/notifications');
  assert.equal(requests[0].headers.Authorization, 'Key secret-1');
  assert.deepEqual(requests[0].body.include_subscription_ids, ['sub-a', 'sub-b']);
  assert.match(requests[0].body.contents.ar, /حان الآن وقت صلاة المغرب/);
  assert.equal(requests[0].body.web_url, 'https://horrass96.com/v3/worship');
  const marked = calls.find((call) => call.url.endsWith('/sent'));
  assert.deepEqual(marked.body.keys.sort(), ['sub-a|maghrib|2026-12-12', 'sub-b|maghrib|2026-12-12']);
});

test('الإرسال: المعلَّم «تم» لا يُرسل تاني، والفشل لا يُعلَّم', async () => {
  const maghrib = egyptianTimes().timeForPrayer(Prayer.Maghrib).getTime();
  const now = maghrib + 20000;
  const already = fakeStore({
    subscribers: [{ id: 'sub-a', ...CAIRO }],
    sent: ['sub-a|maghrib|2026-12-12']
  });
  const skipped = await runAdhanPush(
    { ADHAN_PUSH: already.binding, ONESIGNAL_APP_ID: 'app-1', ONESIGNAL_REST_API_KEY: 'secret-1' },
    async () => { throw new Error('must not be called'); },
    now
  );
  assert.equal(skipped.sent, 0);

  const failing = fakeStore({ subscribers: [{ id: 'sub-a', ...CAIRO }], sent: [] });
  const failed = await runAdhanPush(
    { ADHAN_PUSH: failing.binding, ONESIGNAL_APP_ID: 'app-1', ONESIGNAL_REST_API_KEY: 'secret-1' },
    async () => new Response('{}', { status: 500 }),
    now
  );
  assert.equal(failed.sent, 0);
  assert.equal(failing.calls.some((call) => call.url.endsWith('/sent')), false);
});

test('بلا مفتاح OneSignal: لا إرسال ولا انفجار، ويقول السبب', async () => {
  const maghrib = egyptianTimes().timeForPrayer(Prayer.Maghrib).getTime();
  const { binding } = fakeStore({ subscribers: [{ id: 'sub-a', ...CAIRO }], sent: [] });
  const result = await runAdhanPush(
    { ADHAN_PUSH: binding, ONESIGNAL_APP_ID: 'app-1' },
    async () => { throw new Error('must not be called'); },
    maghrib + 20000
  );
  assert.equal(result.skipped, 'no-key');
  assert.equal(result.sent, 0);
  const unbound = await runAdhanPush({}, async () => { throw new Error('no'); }, Date.now());
  assert.equal(unbound.skipped, 'unconfigured');
});

test('رسالة الإشعار تحمل اسم الصلاة بالعربي ورابط المواقيت', () => {
  const body = pushBody('app-1', 'fajr', ['sub-a'], 12345);
  assert.match(body.contents.ar, /الفجر/);
  assert.equal(body.contents.ar.includes(PRAYER_LABELS.fajr), true);
  assert.equal(body.idempotency_key, 'adhan-fajr-12345');
  assert.equal(body.priority, 10);
});

test('المسار: POST فقط، 503 قبل ربط المخزن، ويقبل الاشتراك والإلغاء', async () => {
  const get = await adhanRoute(new Request('https://horrass96.com' + SUBSCRIBE_PATH), {});
  assert.equal(get.status, 405);
  const wrong = await adhanRoute(new Request('https://horrass96.com' + SUBSCRIBE_PATH, { method: 'GET' }), {});
  assert.equal(wrong.status, 405);
  const other = await adhanRoute(new Request('https://horrass96.com/api/other', { method: 'POST' }), {});
  assert.equal(other, null);

  const payload = JSON.stringify({ subscriptionId: '0f0d3a4e-6b1c', latitude: 30.04, longitude: 31.24, timezone: 'Africa/Cairo' });
  const unbound = await adhanRoute(new Request('https://horrass96.com' + SUBSCRIBE_PATH, { method: 'POST', body: payload }), {});
  assert.equal(unbound.status, 503);

  const { binding, calls } = fakeStore({});
  const ok = await adhanRoute(new Request('https://horrass96.com' + SUBSCRIBE_PATH, { method: 'POST', body: payload }), { ADHAN_PUSH: binding });
  assert.equal(ok.status, 200);
  assert.equal(calls[0].url, 'https://adhan/subscribe');
  assert.equal(calls[0].body.latitude, 30.04);

  const bad = await adhanRoute(new Request('https://horrass96.com' + SUBSCRIBE_PATH, { method: 'POST', body: '{"subscriptionId":"x"}' }), { ADHAN_PUSH: binding });
  assert.equal(bad.status, 400);

  const off = await adhanRoute(
    new Request('https://horrass96.com' + UNSUBSCRIBE_PATH, { method: 'POST', body: JSON.stringify({ subscriptionId: '0f0d3a4e-6b1c' }) }),
    { ADHAN_PUSH: binding }
  );
  assert.equal(off.status, 200);
  assert.equal(calls[calls.length - 1].url, 'https://adhan/unsubscribe');
});

test('مخزن الاشتراكات يحدّث الصف ولا يكرره، ويحذف عند الإلغاء', async () => {
  const { AdhanPush } = await import('./adhan-store.js');
  const tables = {};
  const sql = {
    exec(query, ...bindings) {
      const text = query.trim();
      if (/^CREATE TABLE/.test(text)) return { toArray: () => [], one: () => null };
      if (/^SELECT count/.test(text)) return { one: () => ({ n: Object.keys(tables).length }), toArray: () => [{ n: Object.keys(tables).length }] };
      if (/^SELECT 1 FROM subscribers WHERE id = \?/.test(text)) return { toArray: () => (tables[bindings[0]] ? [{}] : []) };
      if (/^INSERT INTO subscribers/.test(text)) {
        tables[bindings[0]] = { latitude: bindings[1], longitude: bindings[2] };
        return { toArray: () => [], one: () => null };
      }
      if (/^DELETE FROM subscribers/.test(text)) { delete tables[bindings[0]]; return { toArray: () => [], one: () => null }; }
      return { toArray: () => [], one: () => null };
    }
  };
  const store = new AdhanPush({ storage: { sql } });
  const body = { id: 'sub-a', latitude: 30.04, longitude: 31.24, timezone: 'Africa/Cairo', now: 1 };
  const first = await store.fetch(new Request('https://adhan/subscribe', { method: 'POST', body: JSON.stringify(body) }));
  assert.equal((await first.json()).created, true);
  const second = await store.fetch(new Request('https://adhan/subscribe', { method: 'POST', body: JSON.stringify({ ...body, latitude: 30.05 }) }));
  assert.equal((await second.json()).created, false);
  assert.equal(Object.keys(tables).length, 1);
  assert.equal(tables['sub-a'].latitude, 30.05);
  const off = await store.fetch(new Request('https://adhan/unsubscribe', { method: 'POST', body: JSON.stringify({ id: 'sub-a' }) }));
  assert.equal((await off.json()).removed, true);
  assert.equal(Object.keys(tables).length, 0);
});
