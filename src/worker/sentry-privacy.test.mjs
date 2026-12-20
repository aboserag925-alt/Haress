import test from 'node:test';
import assert from 'node:assert/strict';

import { sentryOptions, scrubEvent, scrubText } from './error-reporting.js';

test('no request, user or body data may be collected', () => {
  const { dataCollection } = sentryOptions({ SENTRY_DSN: 'https://key@o1.ingest.sentry.io/2' });
  assert.equal(dataCollection.userInfo, false);
  assert.equal(dataCollection.cookies, false);
  assert.equal(dataCollection.httpHeaders, false);
  assert.deepEqual(dataCollection.httpBodies, []);
  assert.equal(dataCollection.urlQueryParams, false);
  assert.equal(dataCollection.databaseQueryData, false);
  assert.equal(dataCollection.queues, false);
  assert.equal(dataCollection.stackFrameVariables, false);
});

test('the request and the user are removed from an event before sending', () => {
  const event = {
    request: { url: 'https://horrass96.com/v3/?email=a@b.test', data: '{"password":"x"}' },
    user: { email: 'a@b.test', ip_address: '203.0.113.77' },
    message: 'contact fake.person@example.test'
  };
  const scrubbed = scrubEvent(event);
  assert.equal(scrubbed.request, undefined);
  assert.equal(scrubbed.user, undefined);
  assert.equal(scrubbed.message, 'contact [email]');
});

test('emails and phone numbers are redacted inside errors and breadcrumbs', () => {
  const event = {
    exception: { values: [{ type: 'Error', value: 'login failed for fake.person@example.test' }] },
    breadcrumbs: [{ message: 'otp sent to +201000000000', data: { email: 'fake.person@example.test', count: 3 } }]
  };
  const scrubbed = scrubEvent(event);
  assert.equal(scrubbed.exception.values[0].value, 'login failed for [email]');
  assert.equal(scrubbed.breadcrumbs[0].message, 'otp sent to [number]');
  assert.equal(scrubbed.breadcrumbs[0].data.email, '[email]');
  assert.equal(scrubbed.breadcrumbs[0].data.count, 3);
});

test('scrubText leaves ordinary text and non-strings alone', () => {
  assert.equal(scrubText('Request failed with status 500'), 'Request failed with status 500');
  assert.equal(scrubText(undefined), undefined);
  assert.equal(scrubText(42), 42);
});
