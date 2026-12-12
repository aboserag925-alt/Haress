/**
 * مكان الزائر التلقائي لمواقيت الصلاة.
 *
 * Cloudflare بيضيف `request.cf` لكل طلب مار على شبكته، وفيه المدينة والدولة والمنطقة
 * الزمنية وإحداثيات تقريبية على مستوى المدينة. المسار ده بيرجّع القيم دي كـJSON عشان
 * الصفحة تحسب المواقيت على طول من غير ما تطلب إذن تحديد الموقع من الزائر.
 *
 * لو الطلب مش جاي من شبكة Cloudflare (تشغيل محلي) أو القيم ناقصة، بيرجّع القاهرة
 * كافتراضي بدل ما الصفحة تفضل فاضية.
 *
 * الخصوصية: مفيش أي تخزين على الخادم ولا كوكيز؛ الرد `private, no-store` عشان مكانش
 * يتخزن على حافة الشبكة ويتقدّم لزائر تاني.
 */

const PATH = '/api/visitor-location';

// نفس قيم القاهرة اللي الصفحة بتستخدمها لو الطلب نفسه فشل.
export const FALLBACK_LOCATION = Object.freeze({
  latitude: 30.0444,
  longitude: 31.2357,
  city: 'Cairo',
  region: 'Cairo',
  country: 'EG',
  timezone: 'Africa/Cairo',
  source: 'fallback'
});

// Cloudflare بيرجّع "0.0000" لما المكان مش معروف، فالصفر مش إحداثية صالحة هنا.
function coordinate(value, limit) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > limit || number === 0) return null;
  return Math.round(number * 10000) / 10000;
}

function text(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

/**
 * يحوّل `request.cf` إلى مكان واحد تستخدمه الصفحة، أو القاهرة لو مش متاح.
 * القيم النصية بتتقصّ لحد معقول قبل ما ترجع للعميل.
 */
export function visitorLocationFrom(cf) {
  const source = cf && typeof cf === 'object' ? cf : {};
  const latitude = coordinate(source.latitude, 90);
  const longitude = coordinate(source.longitude, 180);
  if (latitude === null || longitude === null) return { ...FALLBACK_LOCATION };
  return {
    latitude,
    longitude,
    city: text(source.city, 80),
    region: text(source.region, 80),
    country: text(source.country, 2).toUpperCase(),
    timezone: text(source.timezone, 64),
    source: 'cloudflare'
  };
}

export function visitorLocationRoute(request) {
  let pathname;
  try { pathname = new URL(request.url).pathname; } catch { return null; }
  if (pathname !== PATH) return null;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { ...headers, Allow: 'GET, HEAD' }
    });
  }
  const body = JSON.stringify(visitorLocationFrom(request.cf));
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
}
