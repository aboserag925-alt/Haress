import test from 'node:test';
import assert from 'node:assert/strict';

import { sentryOptions, instrumentFetch } from './error-reporting.js';

const ctx = { waitUntil() {}, passThroughOnException() {} };

test('Sentry options report errors only: no tracing, no PII', () => {
  const options = sentryOptions({ SENTRY_DSN: 'https://key@o1.ingest.sentry.io/2', DEPLOYMENT_ENV: 'production' });
  assert.equal(options.dsn, 'https://key@o1.ingest.sentry.io/2');
  assert.equal(options.tracesSampleRate, 0);
  assert.equal(options.sendDefaultPii, false);
  assert.equal(options.environment, 'production');
});

test('Sentry stays disabled when the SENTRY_DSN secret is missing or blank', () => {
  assert.equal(sentryOptions({}).dsn, undefined);
  assert.equal(sentryOptions(undefined).dsn, undefined);
  assert.equal(sentryOptions({ SENTRY_DSN: '   ' }).dsn, undefined);
  assert.equal(sentryOptions({}).environment, 'production');
});

test('instrumented fetch returns the handler response unchanged', async () => {
  const handler = instrumentFetch(async () => new Response('ok'));
  const response = await handler(new Request('https://horrass96.com/'), {}, ctx);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
});

test('instrumented fetch still throws the original error', async () => {
  const handler = instrumentFetch(async () => { throw new Error('boom'); });
  await assert.rejects(() => handler(new Request('https://horrass96.com/'), {}, ctx), /boom/);
});
