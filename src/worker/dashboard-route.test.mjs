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
  assert.deepEqual(asked, ['/dashboard/index.html']);
  assert.match(await response.text(), /dashboard/);
});

test('/dashboard/ lands on the same page, and other paths are untouched', async () => {
  const asked = [];
  const env = { ASSETS: { async fetch(request) { asked.push(new URL(String(request.url)).pathname); return new Response('ok'); } } };
  await handleRequest(new Request('https://site.example/dashboard/'), env);
  await handleRequest(new Request('https://site.example/dashboard/index.html'), env);
  assert.deepEqual(asked, ['/dashboard/index.html', '/dashboard/index.html']);
});
