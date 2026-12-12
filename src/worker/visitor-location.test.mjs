import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { FALLBACK_LOCATION, visitorLocationFrom, visitorLocationRoute } from './visitor-location.js';

const CAIRO_CF = {
  city: 'Cairo',
  region: 'Cairo',
  country: 'EG',
  latitude: '30.0444',
  longitude: '31.2357',
  timezone: 'Africa/Cairo'
};
const LONDON_CF = {
  city: 'London',
  region: 'England',
  country: 'GB',
  latitude: '51.5085',
  longitude: '-0.1257',
  timezone: 'Europe/London'
};

function requestWithCf(cf, options = {}) {
  const request = new Request(options.url || 'https://horrass96.com/api/visitor-location', {
    method: options.method || 'GET'
  });
  if (cf) request.cf = cf;
  return request;
}

describe('visitor location from Cloudflare request.cf', () => {
  it('returns the visitor city, coordinates and timezone', () => {
    assert.deepEqual(visitorLocationFrom(CAIRO_CF), {
      latitude: 30.0444,
      longitude: 31.2357,
      city: 'Cairo',
      region: 'Cairo',
      country: 'EG',
      timezone: 'Africa/Cairo',
      source: 'cloudflare'
    });
  });

  it('keeps a southern/eastern visitor exactly as reported', () => {
    const place = visitorLocationFrom(LONDON_CF);
    assert.equal(place.latitude, 51.5085);
    assert.equal(place.longitude, -0.1257);
    assert.equal(place.timezone, 'Europe/London');
    assert.equal(place.country, 'GB');
  });

  it('falls back to Cairo when request.cf is missing', () => {
    assert.deepEqual(visitorLocationFrom(undefined), { ...FALLBACK_LOCATION });
    assert.deepEqual(visitorLocationFrom(null), { ...FALLBACK_LOCATION });
  });

  it('treats 0.0000 as unknown and falls back to Cairo', () => {
    const place = visitorLocationFrom({ ...CAIRO_CF, latitude: '0.0000', longitude: '0.0000' });
    assert.equal(place.source, 'fallback');
    assert.equal(place.latitude, FALLBACK_LOCATION.latitude);
  });

  it('falls back when a coordinate is out of range or not a number', () => {
    for (const cf of [{ latitude: '91', longitude: '31' }, { latitude: 'abc', longitude: '31' }, { longitude: '31' }]) {
      assert.equal(visitorLocationFrom(cf).source, 'fallback');
    }
  });

  it('keeps a visitor without a timezone usable instead of dropping the place', () => {
    const place = visitorLocationFrom({ ...LONDON_CF, timezone: undefined });
    assert.equal(place.source, 'cloudflare');
    assert.equal(place.timezone, '');
  });

  it('trims long or non-text fields before they reach the page', () => {
    const place = visitorLocationFrom({ ...CAIRO_CF, city: 'x'.repeat(400), country: 'eg' });
    assert.equal(place.city.length, 80);
    assert.equal(place.country, 'EG');
  });
});

describe('visitor location route', () => {
  it('answers only its own path', async () => {
    const other = await visitorLocationRoute(requestWithCf(CAIRO_CF, { url: 'https://horrass96.com/api/live-status' }));
    assert.equal(other, null);
  });

  it('is private and never cached at the edge', async () => {
    const response = await visitorLocationRoute(requestWithCf(LONDON_CF));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal((await response.json()).timezone, 'Europe/London');
  });

  it('rejects writes', async () => {
    const response = await visitorLocationRoute(requestWithCf(CAIRO_CF, { method: 'POST' }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Allow'), 'GET, HEAD');
  });

  it('answers HEAD with no body', async () => {
    const response = await visitorLocationRoute(requestWithCf(CAIRO_CF, { method: 'HEAD' }));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
  });

  it('is reachable through the worker and returns the visitor place', async () => {
    const response = await handleRequest(requestWithCf(LONDON_CF), {}, async () => {
      throw new Error('no outbound call expected');
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.city, 'London');
    assert.equal(body.timezone, 'Europe/London');
    assert.equal(body.source, 'cloudflare');
  });

  it('serves the Cairo default through the worker when request.cf is absent', async () => {
    const response = await handleRequest(requestWithCf(null), {}, async () => {
      throw new Error('no outbound call expected');
    });
    const body = await response.json();
    assert.equal(body.source, 'fallback');
    assert.equal(body.timezone, 'Africa/Cairo');
    assert.equal(body.latitude, FALLBACK_LOCATION.latitude);
  });
});
