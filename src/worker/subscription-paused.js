'use strict';

/**
 * إيقاف مؤقت لعرض الاشتراك والسعر على الموقع.
 *
 * قرار محمد (٢٤ ديسمبر ٢٠٢٦): أثناء مراجعة جوجل بلاي لا يظهر على الموقع أي شيء عن الدفع.
 * صفحة الاشتراك نفسها (app/v3/subscription.html) باقية كما هي في المستودع ولم يُحذف منها
 * شيء؛ هذا الملف يحجب المسار وحده ويرد صفحة «غير متاح حاليًا»، وروابط الصفحة أُخرجت من
 * القائمة والفوتر ومن صفحات الشرح.
 *
 * الإرجاع بعد انتهاء المراجعة: اجعل PAYMENTS_PAUSED = false (فيعود المسار لخدمة الصفحة
 * المنشورة كما كانت)، ثم أعد الروابط المحذوفة من صفحات /v3 — وهي كلها في الالتزام نفسه،
 * فـ`git revert` له يعيد الوضع كاملًا.
 */
export const PAYMENTS_PAUSED = true;

/* المسار ومعه صيغته القديمة .html وأي صيغة مرمّزة أو بحروف كبيرة. */
const SUBSCRIPTION_PATH = /^\/v3\/(?:subscri(?:be|ption))(?:\.html)?\/?$/i;

export function isSubscriptionPath(pathname) {
  let path;
  try {
    path = decodeURIComponent(String(pathname || ''));
  } catch {
    return false;
  }
  return SUBSCRIPTION_PATH.test(path.replace(/\/{2,}/g, '/'));
}

export function subscriptionPausedPage(method, securityHeaders) {
  /* التنسيق من /not-found.css نفسه: سياسة الأمان (CSP) تمنع <style> داخلي، وهي السبب نفسه
     الذي جعل صفحة 404 تربط هذا الملف بدل أن تكتب أنماطها في الصفحة. */
  const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>الاشتراك غير متاح حاليًا | استراحة أهل الأثر</title>
<link rel="stylesheet" href="/not-found.css"></head>
<body><main>
  <h1>الاشتراك غير متاح حاليًا</h1>
  <p>صفحة الاشتراك متوقفة مؤقتًا. المكتبة والدروس والتسجيلات مفتوحة كما هي.</p>
  <p><a href="/v3/">العودة إلى الرئيسية</a><a class="alt" href="/v3/library">المكتبة</a></p>
</main></body></html>`;
  return new Response(method === 'HEAD' ? null : html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(securityHeaders || {})
    }
  });
}

/* GET /v3/subscription (و/v3/subscription.html): صفحة «غير متاح حاليًا» بدل الأسعار. */
export function subscriptionPausedRoute(request, options) {
  if (!PAYMENTS_PAUSED) return null;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (!isSubscriptionPath(url.pathname)) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(JSON.stringify({ error: 'طريقة الطلب غير مدعومة.' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Allow: 'GET, HEAD',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  }
  return subscriptionPausedPage(request.method, options && options.securityHeaders);
}
