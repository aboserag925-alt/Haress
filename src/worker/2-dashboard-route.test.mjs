// /dashboard is a clean path for the standalone supervisor page.
import test from 'node:test';
import assert from 'node:assert';
import { handleRequest } from './index.js';

test('a request to /dashboard is served the dashboard page asset', async () => {
  const asked = [];
  const env = {
    ASSETS: {
      async fetch(request) {
        asked.push(new URL(String(request.url)).pathname);
        return new Response('<!doctype html><title>dashboard</title>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    }
  };
  const response = await handleRequest(new Request('https://site.example/dashboard'), env);
  assert.equal(response.status, 200);
  assert.deepEqual(asked, ['/dashboard/']);
  assert.match(await response.text(), /dashboard/);
});

test('/dashboard/ is asked for as the directory URL, and other paths are untouched', async () => {
  const asked = [];
  const env = { ASSETS: { async fetch(request) { asked.push(new URL(String(request.url)).pathname); return new Response('ok'); } } };
  await handleRequest(new Request('https://site.example/dashboard/'), env);
  await handleRequest(new Request('https://site.example/dashboard/index.html'), env);
  assert.deepEqual(asked, ['/dashboard/', '/dashboard/index.html']);
});

// Regression: the asset store canonicalises "<dir>/index.html" to "<dir>/" with a 307.
// The Worker must never ask for the index.html form, or /dashboard loops on itself.
test('/dashboard never redirects to itself when the asset store canonicalises index.html', async () => {
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(String(request.url));
        if (url.pathname === '/dashboard/index.html') {
          return new Response(null, { status: 307, headers: { Location: '/dashboard/' } });
        }
        if (url.pathname === '/dashboard/') {
          return new Response('<!doctype html><title>dashboard</title>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
        return new Response('not found', { status: 404 });
      }
    }
  };
  for (const path of ['/dashboard', '/dashboard/']) {
    const url = 'https://site.example' + path;
    const response = await handleRequest(new Request(url), env);
    const location = response.headers.get('Location');
    assert.notEqual(response.status, 307, path + ' must not redirect');
    assert.ok(!location || new URL(location, url).pathname !== new URL(url).pathname, path + ' must not redirect to itself');
    assert.equal(response.status, 200, path);
  }
});
