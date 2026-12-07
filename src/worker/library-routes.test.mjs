import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';

const ORIGIN = 'https://haress-production.up.railway.app';
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const env = { DEPLOYMENT_ENV: 'production', LIBRARY_BACKEND_URL: ORIGIN, API_BACKEND_URL: ORIGIN, PROXY_SHARED_SECRET: 's3cret' };

function recorder() {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, headers: init.headers, method: init.method }); return new Response('{}', { status: 200 }); };
  return { calls, fetchImpl };
}

test('library GET goes to the recovered backend without credentials or proxy secret', async () => {
  const r = recorder();
  const req = new Request('https://x.test/api/library', { headers: { authorization: 'a', cookie: 'c', apikey: 'k', 'cf-connecting-ip': '1.2.3.4' } });
  const res = await handleRequest(req, env, r.fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(r.calls[0].url, ORIGIN + '/api/library');
  for (const h of ['authorization', 'cookie', 'apikey', 'x-proxy-secret']) assert.equal(r.calls[0].headers.get(h), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('public library GET is cached briefly while private requests are not', async () => {
  const r = recorder();
  const publicResponse = await handleRequest(new Request('https://x.test/api/library'), env, r.fetchImpl);
  assert.equal(publicResponse.headers.get('cache-control'), 'public, max-age=120, s-maxage=120');

  const privateResponse = await handleRequest(new Request('https://x.test/api/library', { headers: { authorization: 'Bearer user-token' } }), env, r.fetchImpl);
  assert.equal(privateResponse.headers.get('cache-control'), 'no-store');
});

test('public lectures GET receives a short cache while authenticated GET and POST do not', async () => {
  const r = recorder();
  const lectureEnv = { ...env, SUPABASE_URL: 'https://uzepglfimareggswjzlf.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc' };
  const publicResponse = await handleRequest(new Request('https://x.test/api/lectures'), lectureEnv, r.fetchImpl);
  assert.equal(publicResponse.headers.get('cache-control'), 'public, max-age=120, s-maxage=120');

  const privateResponse = await handleRequest(new Request('https://x.test/api/lectures', { headers: { cookie: 'session=private' } }), lectureEnv, r.fetchImpl);
  assert.equal(privateResponse.headers.get('cache-control'), 'no-store');

  const postResponse = await handleRequest(new Request('https://x.test/api/lectures', { method: 'POST', body: '{}' }), lectureEnv, r.fetchImpl);
  assert.equal(postResponse.headers.get('cache-control'), 'no-store');
});

test('library file route accepts only a uuid path and GET/HEAD', async () => {
  const r = recorder();
  assert.equal((await handleRequest(new Request('https://x.test/api/library/files/' + UUID), env, r.fetchImpl)).status, 200);
  assert.equal((await handleRequest(new Request('https://x.test/api/library', { method: 'POST' }), env, r.fetchImpl)).status, 405);
  assert.equal(r.calls.length, 1);
});

test('questions accepts only POST on the dedicated route', async () => {
  const r = recorder();
  assert.equal((await handleRequest(new Request('https://x.test/api/questions'), env, r.fetchImpl)).status, 405);
  const ok = await handleRequest(new Request('https://x.test/api/questions', { method: 'POST', body: '{}', headers: { cookie: 'c' } }), env, r.fetchImpl);
  assert.equal(ok.status, 200);
  assert.equal(r.calls[0].headers.get('cookie'), null);
});

test('a library backend other than the recovered origin is refused', async () => {
  const r = recorder();
  const bad = { ...env, LIBRARY_BACKEND_URL: 'https://evil.example' };
  assert.equal((await handleRequest(new Request('https://x.test/api/library'), bad, r.fetchImpl)).status, 503);
  assert.equal(r.calls.length, 0);
});

test('without the production library setting, /api/library answers 404 and calls nothing', async () => {
  const r = recorder();
  const res = await handleRequest(new Request('https://x.test/api/library'), { DEPLOYMENT_ENV: 'production', API_BACKEND_URL: ORIGIN, PROXY_SHARED_SECRET: 's' }, r.fetchImpl);
  assert.equal(res.status, 404);
  assert.equal(r.calls.length, 0);
});

// Preview uses an approved public fixture, never a production backend.
test('preview library uses the published bundled archive, rejects writes and hides drafts', async () => {
  const r = recorder();
  const fixture = {published:true,collections:[{id:'visible',title:'مجالس'},{id:'hidden',title:'Draft',hidden:true}],items:[
    {release:true,file:'majlis-008.mp3',title:'Public lesson',collection:'visible'},
    {release:true,file:'majlis-009.mp3',title:'Hidden lesson',collection:'hidden'},
    {release:true,file:'../../private.mp3',title:'Invalid',collection:'visible'}
  ]};
  const preview = {DEPLOYMENT_ENV:'preview',LIBRARY_BACKEND_URL:ORIGIN,ASSETS:{fetch:async request=>{
    assert.equal(new URL(request.url).pathname,'/v3/archive-audio.json');
    return Response.json(fixture);
  }}};
  const response = await handleRequest(new Request('https://preview.example/api/library'),preview,r.fetchImpl);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const result = await response.json();
  assert.equal(result.source,'preview-bundled-public-archive');
  assert.deepEqual(result.items.map(item=>item.id),['release:majlis-008.mp3']);
  assert.equal(result.items[0].url,'/audio/majlis-008.mp3');
  assert.equal((await handleRequest(new Request('https://preview.example/api/library',{method:'HEAD'}),preview,r.fetchImpl)).status,200);
  assert.equal((await handleRequest(new Request('https://preview.example/api/library',{method:'POST'}),preview,r.fetchImpl)).status,405);
  assert.equal(r.calls.length,0);
  const failed=await handleRequest(new Request('https://preview.example/api/library'),{...preview,ASSETS:{fetch:async()=>new Response(null,{status:404})}},r.fetchImpl);
  assert.equal(failed.status,503);
  assert.equal(r.calls.length,0);
});
