import assert from 'node:assert/strict';
import http from 'node:http';

const port = Number(process.env.PLAY_READER_TEST_PORT || 18768);
const site = 'localhost:' + port;
const reader = '127.0.0.1:' + port;
const appReferer = 'android-app://com.horass96.haress';

function get(path, host, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({host:'127.0.0.1', port, path, headers:{...headers, Host:host}, timeout:5000}, (response) => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', chunk => body += chunk);
      response.on('end', () => resolve({status:response.statusCode, headers:response.headers, body}));
      response.on('error',reject);
    }).on('timeout',function(){ this.destroy(new Error('Local preview timed out')); }).on('error',reject);
  });
}

for (const headers of [{}, {Referer:appReferer}, {'If-None-Match':'"unfiltered"'}]) {
  const res = await get('/v3/?mode=web', reader, headers);
  assert.equal(res.status,200);
  assert.match(res.body,/data-haress-reader="true"/);
  assert.doesNotMatch(res.body,/membersContactTelegram|\/v3\/subscription\.html/);
  assert.doesNotMatch(res.body, /id=[\"']supportDialog|data-(?:reveal|support)-number|supportDialog[\"']\)\.showModal/);
  assert.match(res.headers['cache-control'],/no-store/);
  assert.equal(res.headers.etag,undefined);
}
for (const path of ['/v3/subscription','/v3/%73ubscription.html','/api/pay/paytabs/checkout',
  '/api/members/preview','/v3/sw.js']) {
  assert.equal((await get(path,reader)).status,404);
}
const support = await get('/v3/contact',reader);
assert.match(support.body,/mailto:/);
assert.match(support.body,/https:\/\/t\.me\//);
assert.doesNotMatch(support.body,/عند التواصل بخصوص دفع أو اشتراك/);
const deletion = await get('/v3/delete-account',reader);
assert.equal(deletion.status,200);
assert.match(deletion.body,/id=[\"']deletionForm/);
const regular = await get('/v3/',site);
assert.match(regular.body,/id=[\"']supportDialog/);
const web = await get('/v3/subscription?mode=app',site,{Referer:appReferer});
assert.equal(web.status,200);
assert.match(web.body,/order-cta/);
assert.doesNotMatch(web.body,/data-haress-reader/);
console.log('Reader and web isolation passed against the local Worker.');
