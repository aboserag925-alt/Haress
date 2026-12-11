import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';

// /api/library and /api/library/files/:id are served by the Worker itself from Supabase
// Storage. Nothing under /api/ is forwarded to another backend, so every test here also
// asserts that no request leaves for a host other than the Supabase project.
const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const UUID = '123e4567-e89b-42d3-a456-426614174000';
const MISSING_UUID = '123e4567-e89b-42d3-a456-426614174999';
const MANIFEST_KEY = '/storage/v1/object/haress-media/library/media-index.json';

const env = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: SUPABASE,
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key'
};

const manifest = {
  offset: 41,
  items: [{
    id: UUID,
    storedName: UUID + '.mp3',
    fileName: 'majlis.mp3',
    fileUniqueId: 'file-unique-1',
    mimeType: 'audio/mpeg',
    kind: 'audio',
    category: 'audio',
    title: 'المجلس الأول',
    status: 'approved',
    uploadedAt: '2026-11-30T10:00:00.000Z'
  }]
};

function recorder(options) {
  const opts = options || {};
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    const parsed = new URL(target);
    calls.push({ url: target, method: (init && init.method) || 'GET', headers: new Headers((init && init.headers) || {}) });
    if (parsed.hostname !== 'uzepglfimareggswjzlf.supabase.co') {
      throw new Error('unexpected upstream host: ' + parsed.hostname);
    }
    if (parsed.pathname === MANIFEST_KEY) {
      if (opts.manifestStatus) return new Response('nope', { status: opts.manifestStatus });
      return new Response(JSON.stringify(opts.manifest || manifest), { status: 200 });
    }
    return new Response('AUDIOBYTES', { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '10' } });
  };
  return { calls, fetchImpl };
}

test('serves /api/library from Supabase Storage and calls no other host', async () => {
  const r = recorder();
  const res = await handleRequest(new Request('https://x.test/api/library'), env, r.fetchImpl);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].id, UUID);
  assert.equal(body.items[0].url, '/api/library/files/' + UUID);
  assert.ok(r.calls.length > 0);
  for (const call of r.calls) assert.equal(new URL(call.url).hostname, 'uzepglfimareggswjzlf.supabase.co');
});

test('public library GET is cached briefly while private requests are not', async () => {
  const r = recorder();
  const publicResponse = await handleRequest(new Request('https://x.test/api/library'), env, r.fetchImpl);
  assert.equal(publicResponse.headers.get('cache-control'), 'public, max-age=120, s-maxage=120');

  const privateResponse = await handleRequest(new Request('https://x.test/api/library', { headers: { authorization: 'Bearer user-token' } }), env, r.fetchImpl);
  assert.equal(privateResponse.headers.get('cache-control'), 'no-store');
});

test('library list accepts only GET and HEAD', async () => {
  const r = recorder();
  const res = await handleRequest(new Request('https://x.test/api/library', { method: 'POST', body: '{}' }), env, r.fetchImpl);
  assert.equal(res.status, 405);
  assert.equal(r.calls.length, 0);
});

test('library file route serves an approved item and refuses an unknown id', async () => {
  const r = recorder();
  const served = await handleRequest(new Request('https://x.test/api/library/files/' + UUID), env, r.fetchImpl);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('cache-control'), 'no-store');
  assert.match(served.headers.get('content-disposition'), /^inline/);

  const missing = await handleRequest(new Request('https://x.test/api/library/files/' + MISSING_UUID), env, r.fetchImpl);
  assert.equal(missing.status, 404);
});

test('without the storage configuration /api/library answers the native 404 and calls nothing', async () => {
  const r = recorder();
  const res = await handleRequest(
    new Request('https://x.test/api/library'),
    { DEPLOYMENT_ENV: 'production', SUPABASE_URL: SUPABASE },
    r.fetchImpl
  );
  assert.equal(res.status, 404);
  assert.equal(r.calls.length, 0);
});

test('a failing manifest answers 503 instead of falling back to another backend', async () => {
  const r = recorder({ manifestStatus: 500 });
  const res = await handleRequest(new Request('https://x.test/api/library'), env, r.fetchImpl);
  assert.equal(res.status, 503);
  for (const call of r.calls) assert.equal(new URL(call.url).hostname, 'uzepglfimareggswjzlf.supabase.co');
});
