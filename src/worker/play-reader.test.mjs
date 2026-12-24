import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest } from './index.js';
import { readerPage, readerPathBlocked, readerRequestMode } from './play-reader.js';

const host = 'play.horrass96.com';
const env = { PLAY_READER_HOST: host };
const config = { ...env, ASSETS: { fetch: async () =>
  new Response('<html><main>site</main></html>', { headers: { 'Content-Type': 'text/html' } })
} };
const noNetwork = async () => { throw Error('unexpected backend request'); };

test('mode belongs to the host, never user input or Referer', () => {
  assert.equal(readerRequestMode(new URL('https://'+host+'/v3/'), env), 'reader');
  assert.equal(readerRequestMode(new URL('https://'+host+'/v3/?mode=web'), env), 'reader');
  assert.equal(readerRequestMode(new URL('https://horrass96.com/v3/?mode=app'), env), 'web');
  assert.equal(readerRequestMode(new URL('https://'+host+'/v3/'), {}), 'disabled');
});

test('direct requests to web-only routes and checkout stay closed on reader host', async () => {
  for (const path of ['/v3/subscription.html','/v3/%73ubscription.html','/v3/terms.html',
    '/v3/refund','/v3/members','/v3/members.html','/v3/%6dembers','/v3/pay.html','/v3/pay','/v3/plans','/api/pay/paymob/checkout','/api/pay/paytabs/checkout','/api/members/preview',
    '/dashboard/', '/admin', '/api/admin/members/subscription', '/v3/sw.js']) {
    for (const headers of [{}, {Referer: 'android-app://com.horass96.haress'}]) {
      const res = await handleRequest(new Request('https://'+host+path+'?mode=web', {headers}), config, noNetwork);
      assert.equal(res.status, 404, path);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
    }
  }
  const post = await handleRequest(new Request('https://'+host+'/api/pay/paytabs/checkout',{method:'POST'}),config,noNetwork);
  assert.equal(post.status,404);
  assert.equal(readerPathBlocked('/v3/account'), false);
  assert.equal(readerPathBlocked('/api/member/me'), false);
  assert.equal(readerPathBlocked('/api/member/library'), false);
  assert.equal(readerPathBlocked('/v3/contact.html'), false);
});

test('ordinary site serves original assets, even if caller sends mode/app Referer', async () => {
  const req = new Request('https://horrass96.com/v3/about.html?mode=app',
    {headers: {Referer: 'android-app://com.horass96.haress'}});
  const res = await handleRequest(req, config, noNetwork);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<html><main>site</main></html>');
});

test('the ordinary site also hides the subscription page while payments are paused', async () => {
  const req = new Request('https://horrass96.com/v3/subscription.html?mode=app',
    {headers: {Referer: 'android-app://com.horass96.haress'}});
  const res = await handleRequest(req, config, noNetwork);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /الاشتراك غير متاح حاليًا/);
  assert.doesNotMatch(html, /<main>site<\/main>/);
});

test('unconfigured reader host and missing rewriter never fall back to raw sale UI', async () => {
  const url = new URL('https://'+host+'/v3/');
  assert.equal((await handleRequest(new Request(url), {}, noNetwork)).status, 503);
  assert.equal(readerPage(new Response('<html>hidden</html>',{headers:{'Content-Type':'text/html'}}),url,null).status,503);
});

test('reader HTML strips purchase navigation but retains support and has no cache validators', () => {
  const hooks = new Map();
  class FakeRewriter {
    on(selector, impl) { hooks.set(selector,impl); return this; }
    transform(response) { return response; }
  }
  const res = readerPage(new Response('<html></html>',{headers:{
    'Content-Type':'text/html','Cache-Control':'public, max-age=300','ETag':'web'
  }}), new URL('https://'+host+'/v3/'), FakeRewriter);
  assert.equal(res.headers.get('Cache-Control'),'private, no-store');
  assert.equal(res.headers.get('ETag'),null);
  let mode;
  hooks.get('html').element({setAttribute(name,value){assert.equal(name,'data-haress-reader'); mode=value;}});
  assert.equal(mode,'true');
  const removedSections = [...hooks.keys()].flatMap(key => key.split(',').map(selector => [selector.trim(), hooks.get(key)]));
  for (const selector of ['#members', '[data-v3-target="members"]']) {
    let removed = false;
    removedSections.find(([key]) => key === selector)[1].element({ remove() { removed = true; } });
    assert.equal(removed, true, selector);
  }
  for(const [href, drop] of [['/v3/subscription.html',true],['/v3/members',true],['https://horrass96.com/v3/',true],
    ['/v3/contact.html',false], ['mailto:help@example.org',false], ['https://t.me/support',false]]) {
    let removed = false;
    hooks.get('a[href]').element({getAttribute(){return href;},remove(){removed=true;}});
    assert.equal(removed,drop,href);
  }
});
