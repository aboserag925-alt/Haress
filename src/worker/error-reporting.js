'use strict';

/**
 * Sentry error reporting for the Haress Worker.
 *
 * - Errors only: no performance tracing, no replay, no PII (sendDefaultPii is off).
 * - The DSN arrives as the `SENTRY_DSN` Worker secret, never from the repo. Without it the SDK
 *   stays disabled and the Worker behaves exactly as before, so a missing secret can never take
 *   the site down.
 * - Options are read from env on every request, so rotating the secret needs no code change.
 */

import * as Sentry from '@sentry/cloudflare';

export function sentryOptions(env) {
  const dsn = env && typeof env.SENTRY_DSN === 'string' ? env.SENTRY_DSN.trim() : '';
  const environment = env && typeof env.DEPLOYMENT_ENV === 'string' && env.DEPLOYMENT_ENV
    ? env.DEPLOYMENT_ENV
    : 'production';
  return {
    dsn: dsn || undefined,
    environment,
    // Errors only: tracing and profiling stay off, and no request/user data is attached.
    tracesSampleRate: 0,
    sendDefaultPii: false
  };
}

// Wraps the request handler so an unhandled exception is reported once and still rethrown,
// which keeps Cloudflare's existing error response unchanged.
export function instrumentFetch(fetchHandler) {
  return Sentry.withSentry(sentryOptions, { fetch: fetchHandler }).fetch;
}
