'use strict';

/**
 * Sentry error reporting for the Haress Worker.
 *
 * - Errors only: no performance tracing, no replay, no profiling.
 * - No personal data leaves the Worker. The SDK's own request capture (URL, query string,
 *   headers, cookies, body) is switched off below, and `scrubEvent` removes the request and user
 *   objects and redacts anything that still looks like an email address or a phone number.
 * - The DSN arrives as the `SENTRY_DSN` Worker secret, never from the repo. Without it the SDK
 *   stays disabled and the Worker behaves exactly as before, so a missing secret can never take
 *   the site down.
 * - Options are read from env on every request, so rotating the secret needs no code change.
 */

import * as Sentry from '@sentry/cloudflare';

// كل فئة يمكن أن تحمل بيانات زائر مغلقة: جسم الطلب، الرؤوس، الكوكيز، معاملات الرابط، حقول
// المستخدم، بيانات استعلامات قاعدة البيانات، ومحتوى الرسائل في الطوابير.
const NO_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false
};

// ما يبدو كبيانات شخصية حتى داخل نص خطأ أو breadcrumb.
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_PATTERN = /\+?\d[\d\s()-]{8,}\d/g;

export function scrubText(value) {
  if (typeof value !== 'string') return value;
  return value.replace(EMAIL_PATTERN, '[email]').replace(PHONE_PATTERN, '[number]');
}

function scrubRecord(record) {
  if (!record || typeof record !== 'object') return;
  for (const [key, value] of Object.entries(record)) {
    record[key] = typeof value === 'string' ? scrubText(value) : value;
  }
}

// آخر سدّ قبل الإرسال: لا طلب ولا مستخدم في الحدث، والنصوص ممسوحة.
export function scrubEvent(event) {
  if (!event || typeof event !== 'object') return event;
  delete event.request;
  delete event.user;
  event.message = scrubText(event.message);
  const exceptions = event.exception && Array.isArray(event.exception.values) ? event.exception.values : [];
  for (const exception of exceptions) {
    if (exception && typeof exception.value === 'string') exception.value = scrubText(exception.value);
  }
  const breadcrumbs = Array.isArray(event.breadcrumbs) ? event.breadcrumbs : [];
  for (const breadcrumb of breadcrumbs) {
    if (!breadcrumb || typeof breadcrumb !== 'object') continue;
    breadcrumb.message = scrubText(breadcrumb.message);
    scrubRecord(breadcrumb.data);
  }
  return event;
}

export function sentryOptions(env) {
  const dsn = env && typeof env.SENTRY_DSN === 'string' ? env.SENTRY_DSN.trim() : '';
  const environment = env && typeof env.DEPLOYMENT_ENV === 'string' && env.DEPLOYMENT_ENV
    ? env.DEPLOYMENT_ENV
    : 'production';
  return {
    dsn: dsn || undefined,
    environment,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    dataCollection: NO_DATA_COLLECTION,
    beforeSend: scrubEvent
  };
}

// Wraps the request handler so an unhandled exception is reported once and still rethrown,
// which keeps Cloudflare's existing error response unchanged.
export function instrumentFetch(fetchHandler) {
  return Sentry.withSentry(sentryOptions, { fetch: fetchHandler }).fetch;
}
