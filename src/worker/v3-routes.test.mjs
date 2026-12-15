import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleRequest } from './index.js';

const seen = [];
const env = { ASSETS: { async fetch(req) { seen.push(new URL(req.url).pathname); return new Response('page', { status: 200, headers: { 'Content-Type': 'text/html' } }); } } };
const routesJs = fs.readFileSync(new URL('../../app/v3/routes.js', import.meta.url), 'utf8');
const paths = [...routesJs.matchAll(/'(\/v3\/[a-z\/]*)'/g)].map((m) => m[1]).filter((p) => p !== '/v3/');

describe('v3 view addresses', () => {
  it('routes.js lists the addresses the Worker serves', () => {
    assert.ok(paths.length === 16, 'found ' + paths.length);
  });
  for (const p of paths) {
    it('GET ' + p + ' serves the v3 page', async () => {
      seen.length = 0;
      const r = await handleRequest(new Request('https://site.example' + p), env, async () => new Response('x'));
      assert.equal(r.status, 200);
      assert.equal(seen[0], '/v3/');
      /* عرض المكتبة والتسجيلات يقرأ فهرس الأرشيف ليكتب روابط الدروس في الصفحة، ولا يقرأ غيره. */
      assert.ok(seen.slice(1).every((path) => path === '/v3/archive-audio.json'), seen.join(','));
    });
  }
  it('trailing slash works', async () => {
    seen.length = 0;
    await handleRequest(new Request('https://site.example/v3/library/'), env, async () => new Response('x'));
    assert.equal(seen[0], '/v3/');
    assert.ok(seen.slice(1).every((path) => path === '/v3/archive-audio.json'), seen.join(','));
  });
  it('other paths and methods are untouched', async () => {
    seen.length = 0;
    await handleRequest(new Request('https://site.example/v3/about'), env, async () => new Response('x'));
    await handleRequest(new Request('https://site.example/v3/archive/youtube.js'), env, async () => new Response('x'));
    await handleRequest(new Request('https://site.example/v3/library', { method: 'POST', body: 'x' }), env, async () => new Response('x'));
    assert.ok(!seen.includes('/v3/') || seen.length === 0 || seen.every((s) => s !== '/v3/'));
    assert.deepEqual(seen.slice(0, 2), ['/v3/about', '/v3/archive/youtube.js']);
  });
});
