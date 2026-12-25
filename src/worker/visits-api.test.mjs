// Day totals for the supervisors' server: token only, no page names, and a failure is never a zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleRequest } from './index.js';
import { SiteStats, cairoDay, dayOffset } from './site-stats.js';

const URL_VISITS = 'https://hares.aboserag925.workers.dev/api/supervisors/visits';

/** The real counter over an in-memory database, with the Durable Object's exec() shape. */
function counter() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      return { toArray: () => rows, one: () => rows[0] };
    }
  };
  return new SiteStats({ storage: { sql } }, {});
}

const envWith = (object, token = 'visits-token') => ({
  DEPLOYMENT_ENV: 'production',
  PROXY_SHARED_SECRET: 's',
  SUPERVISOR_VISITS_TOKEN: token,
  SITE_STATS: { idFromName: (name) => name, get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }) }
});

const read = (env, headers = { Authorization: 'Bearer visits-token' }, method = 'GET') =>
  handleRequest(new Request(URL_VISITS, { method, headers }), env, async () => new Response('{}', { status: 404 }));

async function hit(object, day, times) {
  for (let i = 0; i < times; i += 1) {
    const res = await object.fetch(new Request('https://site-stats/hit', { method: 'POST', body: JSON.stringify({ day, kind: 'page', name: '/v3/' }) }));
    assert.equal(res.status, 204);
  }
}

test('the series covers the days up to today, each with its own count', async () => {
  const object = counter();
  const today = cairoDay();
  await hit(object, today, 3);
  await hit(object, dayOffset(today, -1), 2);
  await hit(object, dayOffset(today, -29), 1);
  await hit(object, dayOffset(today, -40), 5);
  const res = await read(envWith(object));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.deepEqual(Object.keys(body), ['today', 'yesterday', 'week', 'total', 'series']);
  assert.deepEqual([body.today, body.yesterday, body.week, body.total], [3, 2, 5, 11]);
  assert.equal(body.series.length, 30);
  assert.deepEqual(body.series.at(0), { day: dayOffset(today, -29), hits: 1 });
  assert.deepEqual(body.series.at(-2), { day: dayOffset(today, -1), hits: 2 });
  assert.deepEqual(body.series.at(-1), { day: today, hits: 3 });
});

test('a missing or wrong token reads nothing', async () => {
  const env = envWith(counter());
  assert.equal((await read(env, {})).status, 401);
  assert.equal((await read(env, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await read(env, undefined, 'POST')).status, 405);
});

test('without the secret the route does not exist', async () => {
  assert.equal((await read(envWith(counter(), ''), { Authorization: 'Bearer ' })).status, 404);
});

test('a failed counter answers an error, not zeros', async () => {
  const res = await read(envWith({ fetch: async () => new Response('{}', { status: 500 }) }));
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'unavailable' });
});
