import test from 'node:test';
import assert from 'node:assert/strict';
import { publicApiRoute, publicLibraryItems, isValidManifest, buildObjectKey } from './public-api.js';
import { handleRequest } from './index.js';

const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const ORIGIN = 'https://hares.aboserag925.workers.dev';
const ID_APPROVED = '123e4567-e89b-42d3-a456-426614174000';
const ID_PENDING = '223e4567-e89b-42d3-a456-426614174111';

const baseEnv = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: SUPABASE,
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  TELEGRAM_BOT_TOKEN: '123456:bot-token',
  TELEGRAM_QUESTIONS_CHAT_ID: '-1001234567890',
  TURNSTILE_SECRET_KEY: 'turnstile-secret'
};

function item(overrides) {
  const id = (overrides && overrides.id) || ID_APPROVED;
  const extension = (overrides && overrides.extension) || '.mp3';
  return {
    id,
    storedName: id + extension,
    fileName: 'majlis.mp3',
    fileUniqueId: 'file-unique-' + id,
    mimeType: 'audio/mpeg',
    kind: 'audio',
    category: 'audio',
    title: 'المجلس الأول',
    status: 'approved',
    uploadedAt: '2026-11-30T10:00:00.000Z',
    ...(overrides || {})
  };
}

function manifestOf(items) {
  return { offset: 41, items };
}

function storageUrl(key) {
  return SUPABASE + '/storage/v1/object/haress-media/' + key;
}

// تحليل العنوان بدل مطابقة نصية، حتى لا تُقرأ عناوين مشابهة كأنها نفس المضيف.
function urlParts(target) {
  const parsed = new URL(String(target));
  return { host: parsed.hostname, path: parsed.pathname };
}

function recorder(options) {
  const opts = options || {};
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init: init || {} });
    const parts = urlParts(target);
    if (parts.host === 'challenges.cloudflare.com' && parts.path === '/turnstile/v0/siteverify') {
      if (opts.turnstileThrows) throw new Error('network');
      return new Response(JSON.stringify(opts.turnstile || { success: true, action: 'submit_question', hostname: 'hares.aboserag925.workers.dev' }), { status: 200 });
    }
    if (parts.host === 'uzepglfimareggswjzlf.supabase.co' && parts.path === '/rest/v1/rpc/consume_question_daily_cap') {
      if (opts.rpcFails) return new Response('boom', { status: 500 });
      return new Response(JSON.stringify(opts.dailyCap === undefined ? true : opts.dailyCap), { status: 200 });
    }
    if (parts.host === 'api.telegram.org') {
      if (opts.telegramFails) return new Response(JSON.stringify({ ok: false }), { status: 200 });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 });
    }
    if (target === storageUrl('library/media-index.json')) {
      if (opts.manifestStatus && opts.manifestStatus !== 200) return new Response('nope', { status: opts.manifestStatus });
      return new Response(JSON.stringify(opts.manifest === undefined ? manifestOf([item()]) : opts.manifest), { status: 200 });
    }
    if (parts.host === 'uzepglfimareggswjzlf.supabase.co' && parts.path.startsWith('/storage/v1/object/')) {
      if (opts.objectStatus) return new Response('nope', { status: opts.objectStatus });
      const body = opts.objectBody === undefined ? 'AUDIOBYTES' : opts.objectBody;
      const headers = { 'Content-Type': 'audio/mpeg', 'Content-Length': String(Buffer.byteLength(body)) };
      if (opts.objectRange) {
        headers['Content-Range'] = opts.objectRange;
        return new Response(body, { status: 206, headers });
      }
      return new Response(body, { status: 200, headers });
    }
    return new Response('{}', { status: 200 });
  };
  return { calls, fetchImpl };
}

function questionsRequest(body, extraHeaders) {
  return new Request(ORIGIN + '/api/questions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Origin: ORIGIN,
      'cf-connecting-ip': '203.0.113.9',
      ...(extraHeaders || {})
    },
    body: JSON.stringify(body)
  });
}

test('publicApiRoute stays out of the way outside production', async () => {
  const r = recorder();
  const response = await publicApiRoute(new Request(ORIGIN + '/api/library'), { ...baseEnv, DEPLOYMENT_ENV: 'preview' }, r.fetchImpl);
  assert.equal(response, null);
  assert.equal(r.calls.length, 0);
});

test('publicApiRoute returns null (native 404) when the Worker secrets are missing', async () => {
  const r = recorder();
  const withoutKey = { ...baseEnv, SUPABASE_SERVICE_ROLE_KEY: '' };
  assert.equal(await publicApiRoute(new Request(ORIGIN + '/api/library'), withoutKey, r.fetchImpl), null);
  assert.equal(await publicApiRoute(new Request(ORIGIN + '/api/library/files/' + ID_APPROVED), withoutKey, r.fetchImpl), null);
  assert.equal(await publicApiRoute(new Request(ORIGIN + '/api/questions'), { ...baseEnv, TELEGRAM_BOT_TOKEN: '' }, r.fetchImpl), null);
  assert.equal(r.calls.length, 0);
});

test('library list returns only approved items, newest first, without the service key', async () => {
  const r = recorder({
    manifest: manifestOf([
      item({ id: ID_APPROVED, uploadedAt: '2026-11-29T10:00:00.000Z' }),
      item({ id: ID_PENDING, status: 'pending', uploadedAt: '2026-12-01T10:00:00.000Z' })
    ])
  });
  const response = await publicApiRoute(new Request(ORIGIN + '/api/library'), baseEnv, r.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].id, ID_APPROVED);
  assert.equal(body.items[0].url, '/api/library/files/' + ID_APPROVED);
  assert.equal(body.items[0].categoryName, 'صوتيات');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=120, s-maxage=120');
  const text = JSON.stringify(body) + JSON.stringify([...response.headers.entries()]);
  assert.equal(text.includes('service-role-key'), false);
  const manifestCall = r.calls.find((call) => call.url === storageUrl('library/media-index.json'));
  assert.equal(manifestCall.init.headers.get('apikey'), 'service-role-key');
});

test('library list is private (no-store) for credentialed requests', async () => {
  const r = recorder();
  const response = await publicApiRoute(new Request(ORIGIN + '/api/library', { headers: { authorization: 'Bearer user' } }), baseEnv, r.fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('an unreadable or invalid manifest fails closed with 503', async () => {
  const missing = recorder({ manifestStatus: 404 });
  const first = await publicApiRoute(new Request(ORIGIN + '/api/library'), baseEnv, missing.fetchImpl);
  assert.equal(first.status, 503);

  const invalid = recorder({ manifest: { items: [{ id: 'not-a-uuid' }] } });
  const second = await publicApiRoute(new Request(ORIGIN + '/api/library'), baseEnv, invalid.fetchImpl);
  assert.equal(second.status, 503);
});

test('an approved file streams from storage with the item headers and no client credentials', async () => {
  const r = recorder();
  const request = new Request(ORIGIN + '/api/library/files/' + ID_APPROVED, {
    headers: { authorization: 'Bearer visitor', cookie: 'session=visitor' }
  });
  const response = await publicApiRoute(request, baseEnv, r.fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'AUDIOBYTES');
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.match(response.headers.get('content-disposition'), /^inline; filename\*=UTF-8''/);
  const objectCall = r.calls.find((call) => call.url === storageUrl('library/audio/' + ID_APPROVED + '/majlis.mp3'));
  assert.ok(objectCall, 'the approved object key must be requested');
  assert.equal(objectCall.init.headers.get('apikey'), 'service-role-key');
  assert.equal(objectCall.init.headers.get('authorization'), 'Bearer service-role-key');
  assert.equal(objectCall.init.headers.get('cookie'), null);
});

test('a pending or unknown file id is 404 and never reaches storage', async () => {
  const r = recorder({ manifest: manifestOf([item({ id: ID_PENDING, status: 'pending' })]) });
  const response = await publicApiRoute(new Request(ORIGIN + '/api/library/files/' + ID_PENDING), baseEnv, r.fetchImpl);
  assert.equal(response.status, 404);
  assert.equal(r.calls.some((call) => urlParts(call.url).path.startsWith('/storage/v1/object/haress-media/library/audio/')), false);
});

test('range requests are forwarded and answered with 206 and Content-Range', async () => {
  const r = recorder({ objectRange: 'bytes 0-9/5000' });
  const response = await publicApiRoute(
    new Request(ORIGIN + '/api/library/files/' + ID_APPROVED, { headers: { Range: 'bytes=0-9' } }),
    baseEnv,
    r.fetchImpl
  );
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 0-9/5000');
  const objectCall = r.calls.find((call) => urlParts(call.url).path.endsWith('/majlis.mp3'));
  assert.equal(objectCall.init.headers.get('Range'), 'bytes=0-9');
});

test('HEAD asks for a single byte and returns headers only', async () => {
  const r = recorder({ objectRange: 'bytes 0-0/5000' });
  const response = await publicApiRoute(new Request(ORIGIN + '/api/library/files/' + ID_APPROVED, { method: 'HEAD' }), baseEnv, r.fetchImpl);
  assert.equal(response.status, 206);
  assert.equal(response.body, null);
  const objectCall = r.calls.find((call) => urlParts(call.url).path.endsWith('/majlis.mp3'));
  assert.equal(objectCall.init.headers.get('Range'), 'bytes=0-0');
});

test('a missing storage object is a 404, not a 502', async () => {
  const r = recorder({ objectStatus: 404 });
  const response = await publicApiRoute(new Request(ORIGIN + '/api/library/files/' + ID_APPROVED), baseEnv, r.fetchImpl);
  assert.equal(response.status, 404);
});

test('non-uuid file paths and unsupported methods do not consume the native route', async () => {
  const r = recorder();
  assert.equal(await publicApiRoute(new Request(ORIGIN + '/api/library/files/not-a-uuid'), baseEnv, r.fetchImpl), null);
  const post = await publicApiRoute(new Request(ORIGIN + '/api/library', { method: 'POST' }), baseEnv, r.fetchImpl);
  assert.equal(post.status, 405);
});

test('questions rejects a GET and a foreign origin', async () => {
  const r = recorder();
  const get = await publicApiRoute(new Request(ORIGIN + '/api/questions'), baseEnv, r.fetchImpl);
  assert.equal(get.status, 405);

  const foreign = await publicApiRoute(
    new Request(ORIGIN + '/api/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', 'cf-connecting-ip': '203.0.113.20' },
      body: JSON.stringify({ question: 'سؤال طويل بما يكفي' })
    }),
    baseEnv,
    r.fetchImpl
  );
  assert.equal(foreign.status, 403);
});

test('a valid question passes Turnstile, counts against the shared cap and reaches Telegram', async () => {
  const r = recorder();
  const response = await publicApiRoute(questionsRequest({ question: 'متى موعد مجلس البخاري القادم؟', turnstileToken: 'token' }, { 'cf-connecting-ip': '203.0.113.30' }), baseEnv, r.fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { telegramSent: true });

  const rpc = r.calls.find((call) => urlParts(call.url).path === '/rest/v1/rpc/consume_question_daily_cap');
  assert.ok(rpc, 'the shared daily budget RPC must be called');
  assert.deepEqual(JSON.parse(rpc.init.body), { p_day: new Date().toISOString().slice(0, 10), p_cap: 200 });

  const telegram = r.calls.find((call) => urlParts(call.url).host === 'api.telegram.org');
  const payload = JSON.parse(telegram.init.body);
  assert.equal(payload.chat_id, '-1001234567890');
  assert.match(payload.text, /سؤال جديد من الموقع/);
  assert.match(payload.text, /متى موعد مجلس البخاري القادم؟/);
  assert.equal(urlParts(telegram.url).path, '/bot123456:bot-token/sendMessage');
});

test('a failed Turnstile check stops the question before Telegram', async () => {
  const r = recorder({ turnstile: { success: false, action: 'submit_question', hostname: 'hares.aboserag925.workers.dev' } });
  const response = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 'bad' }, { 'cf-connecting-ip': '203.0.113.31' }), baseEnv, r.fetchImpl);
  assert.equal(response.status, 403);
  assert.equal(r.calls.some((call) => urlParts(call.url).host === 'api.telegram.org'), false);
});

test('a Turnstile action or hostname mismatch is rejected', async () => {
  const wrongAction = recorder({ turnstile: { success: true, action: 'signup', hostname: 'hares.aboserag925.workers.dev' } });
  const first = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.32' }), baseEnv, wrongAction.fetchImpl);
  assert.equal(first.status, 403);

  const wrongHost = recorder({ turnstile: { success: true, action: 'submit_question', hostname: 'other.example' } });
  const second = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.33' }), baseEnv, wrongHost.fetchImpl);
  assert.equal(second.status, 403);
});

test('the shared daily cap and an unreachable cap service are handled distinctly', async () => {
  const capped = recorder({ dailyCap: false });
  const first = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.34' }), baseEnv, capped.fetchImpl);
  assert.equal(first.status, 429);

  const broken = recorder({ rpcFails: true });
  const second = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.35' }), baseEnv, broken.fetchImpl);
  assert.equal(second.status, 503);
});

test('short questions and non-JSON bodies are refused', async () => {
  const r = recorder();
  const short = await publicApiRoute(questionsRequest({ question: 'سؤال', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.36' }), baseEnv, r.fetchImpl);
  assert.equal(short.status, 400);

  const notJson = await publicApiRoute(
    new Request(ORIGIN + '/api/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: ORIGIN, 'cf-connecting-ip': '203.0.113.37' },
      body: 'hello'
    }),
    baseEnv,
    r.fetchImpl
  );
  assert.equal(notJson.status, 415);
});

test('a Telegram rejection is reported as 502 with telegramSent false', async () => {
  const r = recorder({ telegramFails: true });
  const response = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.38' }), baseEnv, r.fetchImpl);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'تعذر تأكيد إرسال السؤال إلى Telegram.', telegramSent: false });
});

test('the per-address rate limit stops a sixth question from the same visitor', async () => {
  const r = recorder();
  const headers = { 'cf-connecting-ip': '203.0.113.39' };
  for (let index = 0; index < 5; index += 1) {
    const ok = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, headers), baseEnv, r.fetchImpl);
    assert.equal(ok.status, 200, 'question ' + (index + 1));
  }
  const blocked = await publicApiRoute(questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, headers), baseEnv, r.fetchImpl);
  assert.equal(blocked.status, 429);
});

test('handleRequest serves /api/library natively once the secrets exist', async () => {
  const r = recorder();
  const response = await handleRequest(
    new Request(ORIGIN + '/api/library'),
    { ...baseEnv },
    r.fetchImpl
  );
  assert.equal(response.status, 200);
  assert.equal(r.calls.some((call) => urlParts(call.url).host === 'haress-production.up.railway.app'), false);
});

test('manifest validation accepts legacy document keys and rejects traversal names', () => {
  const documentItem = item({
    id: '323e4567-e89b-42d3-a456-426614174222',
    extension: '.pdf',
    fileName: 'kitab.pdf',
    mimeType: 'application/pdf',
    kind: 'document',
    category: 'books',
    objectKey: buildObjectKey('other', '323e4567-e89b-42d3-a456-426614174222', 'kitab.pdf')
  });
  assert.equal(isValidManifest(manifestOf([documentItem])), true);
  assert.equal(buildObjectKey('document', documentItem.id, 'kitab.pdf'), 'library/books/' + documentItem.id + '/kitab.pdf');
  assert.equal(isValidManifest(manifestOf([{ ...documentItem, storedName: '..%2Fescape.pdf' }])), false);
  assert.equal(isValidManifest(manifestOf([{ ...documentItem, objectKey: 'library/books/other/file.pdf' }])), false);
});

test('publicLibraryItems keeps the list shape the page expects', () => {
  const items = publicLibraryItems(manifestOf([item({ status: 'removed' }), item({ id: ID_PENDING })]));
  assert.deepEqual(items.map((entry) => entry.id), [ID_PENDING]);
  assert.deepEqual(Object.keys(items[0]).sort(), [
    'category', 'categoryName', 'fileName', 'id', 'kind', 'mimeType', 'title', 'uploadedAt', 'url'
  ]);
});

test('the shared counter decides the per-address limit for every isolate', async () => {
  const r = recorder();
  const calls = [];
  const env = {
    ...baseEnv,
    ASSISTANT_LIMITER: {
      idFromName: () => 'assistant',
      get: () => ({
        fetch: async (url, init) => {
          calls.push({ url: String(url), body: JSON.parse(init.body) });
          return new Response(JSON.stringify({ allowed: false, remaining: 0, resetAt: Date.now() + 60000 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
      })
    }
  };
  const response = await publicApiRoute(
    questionsRequest({ question: 'سؤال طويل بما يكفي', turnstileToken: 't' }, { 'cf-connecting-ip': '203.0.113.77' }),
    env,
    r.fetchImpl
  );
  assert.equal(response.status, 429);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.address, 'questions:203.0.113.77');
  assert.equal(calls[0].body.limit, 5);
});
