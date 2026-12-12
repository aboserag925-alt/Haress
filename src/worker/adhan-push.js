'use strict';

/**
 * تنبيه الأذان — إشعار يوصل الزائر والموقع مقفول.
 *
 * الفكرة: المتصفح بيشترك في OneSignal (push.js)، والخادم بيحتفظ بمعرّف الاشتراك وبمكان
 * الزائر فقط. والـcron اللي شغال أصلًا كل دقيقة بيحسب مواقيت كل مشترك بمكتبة adhan نفسها
 * اللي بتحسب بها الصفحة، فالتنبيه يضرب في وقته المحلي هو، لا في وقت ثابت للجميع.
 *
 * المسارين:
 *   POST /api/adhan/subscribe    { subscriptionId, latitude, longitude, timezone, method, madhab }
 *   POST /api/adhan/unsubscribe  { subscriptionId }
 *
 * ولو مفتاح OneSignal (ONESIGNAL_REST_API_KEY) مش متسجّل، الاشتراك بيتخزن عادي لكن مفيش
 * إرسال، والـcron بيقول كده في اللوج بدل ما يفضل ساكت.
 *
 * ملاحظة صوتية: إشعار الويب ما بيشغّلش ملف صوت من عندنا — بيرنّ بنغمة الجهاز نفسها.
 * صوت الأذان (المنشاوي أو غيره) بيشتغل من صفحة الموقع نفسها، وهو ده اللي بيغطيه adhan-audio.js.
 */

import { CalculationMethod, Coordinates, Madhab, Prayer, PrayerTimes } from 'adhan';

export const SUBSCRIBE_PATH = '/api/adhan/subscribe';
export const UNSUBSCRIBE_PATH = '/api/adhan/unsubscribe';
export const NOTIFICATIONS_ENDPOINT = 'https://api.onesignal.com/notifications';
export const PRAYERS_URL = 'https://horrass96.com/v3/worship';

export const PRAYERS = Object.freeze(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']);
export const PRAYER_LABELS = Object.freeze({
  fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء'
});

const PRAYER_ENUM = {
  fajr: Prayer.Fajr, dhuhr: Prayer.Dhuhr, asr: Prayer.Asr, maghrib: Prayer.Maghrib, isha: Prayer.Isha
};
const METHODS = Object.freeze({ egypt: 'Egyptian', umm: 'UmmAlQura', mwl: 'MuslimWorldLeague' });
const METHOD_VALUES = Object.freeze(['auto', 'egypt', 'umm', 'mwl']);
const MADHAB_VALUES = Object.freeze(['shafi', 'hanafi']);

// الـcron بيلف كل دقيقة؛ النافذة أوسع قليلًا من دقيقة عشان تأخير التنفيذ ما يفوّتش صلاة.
const DUE_WINDOW_MS = 90 * 1000;
const MAX_BODY_BYTES = 1024;
const MAX_IDS_PER_REQUEST = 1000;
const SUBSCRIPTION_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ONE_SIGNAL_TIMEOUT_MS = 8000;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function text(value, max) {
  return String(value === null || value === undefined ? '' : value).trim().slice(0, max);
}

export function validTimezone(value) {
  const zone = text(value, 64);
  if (!zone) return false;
  if (zone !== 'UTC' && !/^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/* طريقة الحساب «auto» تتبع المنطقة الزمنية، بنفس قاعدة الصفحة (v3-runtime.js) حتى يطابق
   التنبيه الوقت المعروض على الزائر. */
export function methodFor(method, timezone) {
  if (METHOD_VALUES.includes(method) && method !== 'auto') return method;
  if (timezone === 'Africa/Cairo') return 'egypt';
  if (/^Asia\/(Riyadh|Makkah|Kuwait|Qatar|Bahrain)$/.test(timezone)) return 'umm';
  return 'mwl';
}

export function paramsFor(method, timezone, madhab) {
  const factory = CalculationMethod[METHODS[methodFor(method, timezone)]];
  const params = factory();
  params.madhab = madhab === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  return params;
}

/* الإحداثيات تُقرَّب لدقيقتين عشريتين (نحو كيلومتر) قبل أن تُخزَّن: فروق الكيلومتر لا تغيّر
   وقت الصلاة بدقيقة، والتقريب يقلّل ما نعرفه عن مكان الزائر إلى أقصى حد. */
export function roundCoordinate(value) {
  return Math.round(Number(value) * 100) / 100;
}

export function sanitizeSubscription(input) {
  const body = input && typeof input === 'object' ? input : {};
  const subscriptionId = text(body.subscriptionId, 64);
  if (!SUBSCRIPTION_ID.test(subscriptionId)) return { ok: false, error: 'معرّف الاشتراك غير صالح.' };
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) return { ok: false, error: 'خط العرض غير صالح.' };
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) return { ok: false, error: 'خط الطول غير صالح.' };
  if (!validTimezone(body.timezone)) return { ok: false, error: 'المنطقة الزمنية غير صالحة.' };
  const method = METHOD_VALUES.includes(body.method) ? body.method : 'auto';
  const madhab = MADHAB_VALUES.includes(body.madhab) ? body.madhab : 'shafi';
  return {
    ok: true,
    value: {
      subscriptionId,
      latitude: roundCoordinate(latitude),
      longitude: roundCoordinate(longitude),
      timezone: text(body.timezone, 64),
      method,
      madhab
    }
  };
}

export function sanitizeId(input) {
  const id = text(input && input.subscriptionId, 64);
  return SUBSCRIPTION_ID.test(id) ? id : '';
}

/* التاريخ المحلي للمشترك (YYYY-MM-DD)، لأن «يوم» الصلاة يبدأ عند غروب شمسه لا عند UTC. */
export function localDate(timezone, now) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(now));
}

function shiftDate(dateText, days) {
  const base = new Date(dateText + 'T12:00:00Z');
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/* مكتبة adhan تقرأ اليوم من حقول التاريخ بالتوقيت المحلي للعزل (UTC في العامل)، فمنتصف
   نهار UTC للتاريخ المطلوب يعطي نفس اليوم بلا انزلاق. */
function utcNoon(dateText) {
  return new Date(dateText + 'T12:00:00Z');
}

export function prayerInstants(subscriber, dateText) {
  const times = new PrayerTimes(
    new Coordinates(subscriber.latitude, subscriber.longitude),
    utcNoon(dateText),
    paramsFor(subscriber.method, subscriber.timezone, subscriber.madhab)
  );
  return PRAYERS.map((name) => {
    const at = times.timeForPrayer(PRAYER_ENUM[name]);
    return { name, date: dateText, at: at ? at.getTime() : null };
  }).filter((entry) => Number.isFinite(entry.at));
}

/* الصلوات التي حان وقتها في النافذة الأخيرة. نفحص اليوم وأمس وغدًا: المنطقة الزمنية للمشترك
   قد تكون في يوم غير اليوم الذي نراه، أو قريبًا من منتصف الليل. */
export function duePrayers(subscriber, now) {
  if (!subscriber || !validTimezone(subscriber.timezone)) return [];
  const today = localDate(subscriber.timezone, now);
  const due = [];
  for (const dateText of [shiftDate(today, -1), today, shiftDate(today, 1)]) {
    let list = [];
    try { list = prayerInstants(subscriber, dateText); } catch { list = []; }
    for (const entry of list) {
      if (entry.at > now - DUE_WINDOW_MS && entry.at <= now) {
        due.push({ ...entry, key: subscriber.id + '|' + entry.name + '|' + dateText });
      }
    }
  }
  return due;
}

export function pushBody(appId, prayer, subscriptionIds, bucket) {
  const label = PRAYER_LABELS[prayer] || '';
  return {
    app_id: appId,
    include_subscription_ids: subscriptionIds,
    target_channel: 'push',
    headings: { en: 'Prayer time', ar: 'مواقيت الصلاة' },
    contents: { en: 'It is time for ' + prayer + ' prayer.', ar: 'حان الآن وقت صلاة ' + label },
    web_url: PRAYERS_URL,
    // تنبيه صلاة ما ينفعش يوصل بعد وقته: ساعة واحدة حد أقصى، وأولوية عالية.
    ttl: 3600,
    priority: 10,
    idempotency_key: 'adhan-' + prayer + '-' + bucket
  };
}

async function sendGroup(fetchImpl, apiKey, appId, prayer, bucket, ids) {
  const response = await fetchImpl(NOTIFICATIONS_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: 'Key ' + apiKey
    },
    body: JSON.stringify(pushBody(appId, prayer, ids, bucket)),
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ONE_SIGNAL_TIMEOUT_MS) : undefined
  });
  return Boolean(response && response.ok);
}

/**
 * عمل الـcron: يقرأ المشتركين، يحسب اللي حان وقته، ويبعت لكل مجموعة (صلاة + دقيقة) رسالة
 * واحدة بأرقام اشتراكاتها. ولو الإرسال فشل ما بيتسجّلش «تم»، فالدقيقة اللي بعدها بتحاول تاني.
 */
export async function runAdhanPush(env, fetchImpl, now) {
  const binding = env && env.ADHAN_PUSH;
  if (!binding || typeof binding.get !== 'function') return { skipped: 'unconfigured' };
  const stub = binding.get(binding.idFromName('adhan'));

  let snapshot = null;
  try {
    const response = await stub.fetch('https://adhan/due', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ now })
    });
    if (!response.ok) return { skipped: 'store' };
    snapshot = await response.json();
  } catch {
    return { skipped: 'store' };
  }

  const subscribers = Array.isArray(snapshot && snapshot.subscribers) ? snapshot.subscribers : [];
  if (subscribers.length === 0) return { subscribers: 0, due: 0, sent: 0 };
  const alreadySent = new Set(Array.isArray(snapshot && snapshot.sent) ? snapshot.sent : []);

  const pending = [];
  for (const subscriber of subscribers) {
    for (const entry of duePrayers(subscriber, now)) {
      if (!alreadySent.has(entry.key)) pending.push({ subscriber, entry });
    }
  }
  if (pending.length === 0) return { subscribers: subscribers.length, due: 0, sent: 0 };

  const apiKey = text(env.ONESIGNAL_REST_API_KEY, 200);
  const appId = text(env.ONESIGNAL_APP_ID, 64);
  if (!apiKey || !appId) return { subscribers: subscribers.length, due: pending.length, sent: 0, skipped: 'no-key' };

  const groups = new Map();
  for (const { subscriber, entry } of pending) {
    const bucket = Math.floor(entry.at / 60000);
    const groupKey = entry.name + '|' + bucket;
    if (!groups.has(groupKey)) groups.set(groupKey, { prayer: entry.name, bucket, ids: [], keys: [] });
    const group = groups.get(groupKey);
    group.ids.push(subscriber.id);
    group.keys.push(entry.key);
  }

  let sent = 0;
  const sentKeys = [];
  for (const group of groups.values()) {
    for (let start = 0; start < group.ids.length; start += MAX_IDS_PER_REQUEST) {
      const ids = group.ids.slice(start, start + MAX_IDS_PER_REQUEST);
      const keys = group.keys.slice(start, start + MAX_IDS_PER_REQUEST);
      let ok = false;
      try {
        ok = await sendGroup(fetchImpl, apiKey, appId, group.prayer, group.bucket, ids);
      } catch {
        ok = false;
      }
      if (!ok) continue;
      sent += ids.length;
      sentKeys.push(...keys);
    }
  }

  if (sentKeys.length > 0) {
    try {
      await stub.fetch('https://adhan/sent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys: sentKeys, now })
      });
    } catch { /* الإرسال تم؛ وأسوأ حالة إن التنبيه يتكرر مرة واحدة */ }
  }

  return { subscribers: subscribers.length, due: pending.length, sent };
}

/** مسارا الاشتراك والإلغاء. */
export async function adhanRoute(request, env) {
  let url = null;
  try { url = new URL(request.url); } catch { return null; }
  const subscribing = url.pathname === SUBSCRIBE_PATH;
  const unsubscribing = url.pathname === UNSUBSCRIBE_PATH;
  if (!subscribing && !unsubscribing) return null;
  if (request.method !== 'POST') return json(405, { error: 'الطريقة غير مدعومة.' });

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: 'الطلب أكبر من المسموح.' });
  let body = null;
  try { body = JSON.parse(raw || '{}'); } catch { return json(400, { error: 'طلب غير صالح.' }); }

  const binding = env && env.ADHAN_PUSH;
  if (!binding || typeof binding.get !== 'function') {
    return json(503, { error: 'تنبيه الأذان غير مفعّل على الخادم بعد.' });
  }
  const stub = binding.get(binding.idFromName('adhan'));

  if (unsubscribing) {
    const id = sanitizeId(body);
    if (!id) return json(400, { error: 'معرّف الاشتراك غير صالح.' });
    try {
      await stub.fetch('https://adhan/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
    } catch {
      return json(502, { error: 'تعذر إلغاء التنبيه الآن. حاول مرة أخرى.' });
    }
    return json(200, { ok: true });
  }

  const clean = sanitizeSubscription(body);
  if (!clean.ok) return json(400, { error: clean.error });
  const value = clean.value;
  try {
    const response = await stub.fetch('https://adhan/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: value.subscriptionId,
        latitude: value.latitude,
        longitude: value.longitude,
        timezone: value.timezone,
        method: value.method,
        madhab: value.madhab,
        now: Date.now()
      })
    });
    if (!response.ok) {
      return json(503, { error: 'تعذر حفظ تنبيه الأذان الآن. حاول لاحقًا.' });
    }
  } catch {
    return json(502, { error: 'تعذر حفظ تنبيه الأذان الآن. حاول لاحقًا.' });
  }
  return json(200, { ok: true });
}
