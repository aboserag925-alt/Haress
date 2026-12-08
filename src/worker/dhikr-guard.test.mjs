import test from 'node:test';
import assert from 'node:assert/strict';
import { dhikrGuardRoute, dhikrWritePath } from './dhikr-guard.js';

const request = (path, method = 'POST') => new Request('https://play.horrass96.com' + path, { method });

test('every dhikr write path is refused with 410 and stores nothing', async () => {
  for (const path of ['/api/dhikr', '/api/user-data/dhikr', '/api/dhikr-counts']) {
    for (const method of ['POST', 'PUT', 'PATCH', 'GET']) {
      const response = dhikrGuardRoute(request(path, method));
      assert.ok(response, path + ' ' + method + ' must be handled');
      assert.equal(response.status, 410, path + ' ' + method + ' must return 410 Gone');
      const payload = await response.json();
      assert.equal(payload.error, 'dhikr_counters_are_device_only');
      assert.equal(payload.storage, 'device');
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
});

test('the refusal is decided from the path alone: no body read, no database call', async () => {
  const source = await import('node:fs').then((fs) => fs.readFileSync(new URL('./dhikr-guard.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(source, /supabase/i, 'the guard must not reach Supabase');
  assert.doesNotMatch(source, /\.json\(\)|request\.text\(\)/, 'the guard must not read the request body');
  assert.doesNotMatch(source, /\bfetch\(/, 'the guard must not call out anywhere');
  assert.equal(dhikrGuardRoute.length, 1, 'the guard takes only the request, so it cannot touch env or a fetch implementation');
});

test('prayer-time settings and every other route are untouched', () => {
  for (const path of ['/api/track', '/api/lectures', '/api/admin/session', '/api/members/session',
    '/api/user-data', '/api/prayer-times', '/v3/', '/v3/settings']) {
    assert.equal(dhikrGuardRoute(request(path)), null, path + ' must not be intercepted');
    assert.equal(dhikrWritePath(path), false);
  }
});

test('the worker calls the guard before any other API route', async () => {
  const fs = await import('node:fs');
  const index = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(index, /import \{ dhikrGuardRoute \} from '\.\/dhikr-guard\.js';/);
  const guardAt = index.indexOf('dhikrGuardRoute(request)');
  assert.ok(guardAt > 0, 'the worker must call the guard');
  for (const later of ['publicApiRoute(', 'memberApiRoute(', 'lessonsApiRoute(', '/api/track']) {
    assert.ok(guardAt < index.indexOf(later), 'the guard must run before ' + later);
  }
});
