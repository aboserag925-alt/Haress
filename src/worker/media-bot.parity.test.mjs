// Parity test for the Telegram media bot: the same updates go to the Railway polling code
// (server/media-library.js processBatch) and to the Worker (processMediaUpdate). Telegram calls,
// final manifest and stored objects must match. UUIDs are generated per run, so they are mapped
// to stable labels in order of appearance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { processMediaUpdate, MediaBotQueue, mediaWebhookRoute } from './media-bot.js';
import { handleRequest } from './index.js';

const require = createRequire(import.meta.url);
const { createMediaLibrary } = require('../../server/media-library.js');
const { MemoryStore } = require('../../server/media-storage.js');

const GROUP = '-1002660217755';
const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const MANIFEST = 'library/media-index.json';
const baseEnv = { TELEGRAM_BOT_TOKEN: '111:bot', TELEGRAM_MEDIA_GROUP_ID: GROUP, TELEGRAM_MEDIA_ENABLED: 'true' };
const workerEnv = (extra) => ({ DEPLOYMENT_ENV: 'production', ...baseEnv, SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'service-key', ...(extra || {}) });

const FILES = {
  f_mp3: Buffer.from('mp3-bytes-1'),
  f_pdf: Buffer.from('%PDF-1.4 fake'),
  f_voice: Buffer.from('ogg-voice'),
  f_photo: Buffer.from('jpeg-photo'),
  f_big: Buffer.from('x'),
  f_empty: Buffer.alloc(0)
};

function makeTelegram(options) {
  const opts = options || {};
  const calls = [];
  let sendFailures = opts.failSendOnce ? 1 : 0;
  const admins = new Set([1, 2]);
  async function handle(url, init) {
    const target = String(url);
    const m = target.match(/^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/);
    if (m) {
      const payload = JSON.parse(init.body);
      calls.push({ method: m[1], payload });
      const ok = (result) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
      if (m[1] === 'getFile') return payload.file_id === 'bad_path' ? ok({ file_path: '../etc/passwd' }) : ok({ file_path: 'documents/' + payload.file_id });
      if (m[1] === 'getChatMember') return ok({ status: admins.has(payload.user_id) ? 'administrator' : 'member' });
      if (m[1] === 'sendMessage' && sendFailures > 0) { sendFailures -= 1; return new Response(JSON.stringify({ ok: false }), { status: 400 }); }
      return ok({});
    }
    const d = target.match(/^https:\/\/api\.telegram\.org\/file\/bot[^/]+\/documents\/(\w+)$/);
    if (d) {
      calls.push({ method: 'download', payload: { file: d[1] } });
      const bytes = FILES[d[1]];
      return bytes ? new Response(bytes, { status: 200 }) : new Response('', { status: 404 });
    }
    return null;
  }
  return { calls, handle };
}

// Supabase Storage fake that speaks the REST calls the Worker makes, over the same Map semantics as MemoryStore.
function makeStorageRest(objects) {
  return async function (url, init) {
    const target = new URL(String(url));
    const headers = new Headers((init && init.headers) || {});
    if (target.hostname !== 'uzepglfimareggswjzlf.supabase.co' || !target.pathname.startsWith('/storage/v1/object/')) return null;
    assert.equal(headers.get('apikey'), 'service-key');
    const method = (init && init.method) || 'GET';
    if (method === 'DELETE') {
      for (const key of JSON.parse(init.body).prefixes) objects.delete(key);
      return new Response('[]', { status: 200 });
    }
    const key = decodeURIComponent(target.pathname.replace('/storage/v1/object/haress-media/', ''));
    if (method === 'POST') {
      if (objects.has(key) && headers.get('x-upsert') !== 'true') return new Response('{}', { status: 400 });
      objects.set(key, Buffer.from(init.body));
      return new Response('{}', { status: 200 });
    }
    const body = objects.get(key);
    if (!body) return new Response('{"statusCode":"404","error":"not_found"}', { status: 404 });
    if (headers.get('range')) return new Response(body.subarray(0, 1), { status: 206, headers: { 'Content-Range': 'bytes 0-0/' + body.length } });
    return new Response(body, { status: 200 });
  };
}

function lastReviewId(calls) {
  for (let i = calls.length - 1; i >= 0; i -= 1) {
    const kb = calls[i].payload && calls[i].payload.reply_markup;
    if (kb) return kb.inline_keyboard[0][0].callback_data.split(':')[2];
  }
  return null;
}

async function runRailway(steps, options) {
  const tele = makeTelegram(options);
  const store = new MemoryStore();
  const lib = createMediaLibrary({
    env: { ...baseEnv, TELEGRAM_MEDIA_TOPIC_MAP: options && options.topicMap },
    fetch: async (url, init) => tele.handle(url, init),
    storage: store
  });
  let updateId = 100;
  for (const step of steps) {
    const update = step({ lastId: () => lastReviewId(tele.calls), next: () => (updateId += 1) });
    await lib.processBatch([{ update_id: updateId, ...update }], true);
  }
  return { calls: tele.calls, objects: new Map([...store.objects].map(([k, v]) => [k, v.body])) };
}

async function runWorker(steps, options) {
  const tele = makeTelegram(options);
  const objects = new Map();
  const rest = makeStorageRest(objects);
  const fetchImpl = async (url, init) => (await tele.handle(url, init)) || (await rest(url, init)) || new Response('no', { status: 500 });
  const env = workerEnv(options && options.topicMap ? { TELEGRAM_MEDIA_TOPIC_MAP: options.topicMap } : {});
  let updateId = 100;
  for (const step of steps) {
    const update = step({ lastId: () => lastReviewId(tele.calls), next: () => (updateId += 1) });
    try {
      await processMediaUpdate({ update_id: updateId, ...update }, env, fetchImpl);
    } catch { /* a failing update is skipped, as on Railway */ }
  }
  return { calls: tele.calls, objects };
}

function canon(run) {
  const labels = new Map();
  const label = (value) => value.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => {
    if (!labels.has(id)) labels.set(id, 'ID' + (labels.size + 1));
    return labels.get(id);
  });
  const manifestBytes = run.objects.get(MANIFEST);
  const manifest = manifestBytes ? JSON.parse(Buffer.from(manifestBytes).toString('utf8')) : null;
  if (manifest) for (const item of manifest.items) { if (item.reviewedAt) item.reviewedAt = 'TS'; if (item.removedAt) item.removedAt = 'TS'; }
  // نسخ الاحتياطي اليومية سلوك في الوركر وحده (Railway مش بيعملها)، فمش جزء من مقارنة التطابق.
  const objects = [...run.objects]
    .filter(([k]) => k !== MANIFEST && !k.startsWith(MANIFEST.replace(/\.json$/, '') + '.backup-'))
    .map(([k, v]) => [k, Buffer.from(v).toString('utf8')]).sort();
  return JSON.parse(label(JSON.stringify({ calls: run.calls, manifest, objects })));
}

const msg = (extra) => ({ message: { date: 1764500000, chat: { id: Number(GROUP) }, from: { id: 1 }, ...extra } });
const doc = (file_id, name, extra) => msg({ document: { file_id, file_unique_id: 'u_' + file_id, file_name: name, file_size: 100, ...(extra || {}) }, ...((extra && extra.msg) || {}) });
const click = (kind, user) => (ctx) => ({ callback_query: { id: 'cb' + ctx.next(), from: { id: user || 1 }, data: 'media:' + kind + ':' + ctx.lastId(), message: { message_id: 55, chat: { id: Number(GROUP) } } } });
const send = (update) => () => update;

const SCENARIOS = [
  ['mp3 upload then approve', [send(doc('f_mp3', 'مجلس_1.mp3', {})), click('approve')]],
  ['upload with category hashtag and title', [send(msg({ document: { file_id: 'f_pdf', file_unique_id: 'u1', file_name: 'book.pdf', file_size: 10 }, caption: 'شرح الواسطية #كتب' })), click('approve')]],
  ['upload then reject deletes the object', [send(doc('f_mp3', 'a.mp3')), click('reject')]],
  ['approve by non-admin is refused', [send(doc('f_mp3', 'a.mp3')), click('approve', 99)]],
  ['voice message', [send(msg({ voice: { file_id: 'f_voice', file_unique_id: 'uv', file_size: 10, mime_type: 'audio/ogg' } })), click('approve')]],
  ['photo uses the largest size', [send(msg({ photo: [{ file_id: 'f_photo', file_unique_id: 'p1', file_size: 5 }, { file_id: 'f_photo', file_unique_id: 'p2', file_size: 9 }] }))]],
  ['unsupported type is ignored', [send(doc('f_pdf', 'archive.zip'))]],
  ['file over 20 MB is refused with a message', [send(doc('f_big', 'big.mp3', { file_size: 21 * 1024 * 1024 }))]],
  ['duplicate unique id is ignored', [send(doc('f_mp3', 'a.mp3')), send(doc('f_mp3', 'a.mp3'))]],
  ['other chat is ignored', [send({ message: { chat: { id: 5 }, from: { id: 1 }, document: { file_id: 'f_mp3', file_unique_id: 'x', file_name: 'a.mp3' } } })]],
  ['empty download is skipped', [send(doc('f_empty', 'e.mp3'))]],
  ['invalid telegram file path is skipped', [send(doc('bad_path', 'a.mp3'))]],
  ['failed review message rolls the upload back', [send(doc('f_mp3', 'a.mp3')), send(doc('f_pdf', 'b.pdf'))], { failSendOnce: true }],
  ['media-remove by admin', [send(doc('f_mp3', 'a.mp3')), click('approve'), (ctx) => msg({ text: '/media-remove ' + ctx.lastId() })]],
  ['media-remove by non-admin', [send(doc('f_mp3', 'a.mp3')), click('approve'), (ctx) => msg({ from: { id: 99 }, text: '/media-remove ' + ctx.lastId() })]],
  ['media-remove unknown id', [send(msg({ text: '/media-remove 123e4567-e89b-42d3-a456-426614174000' }))]],
  ['callback from another chat', [send(doc('f_mp3', 'a.mp3')), (ctx) => ({ callback_query: { id: 'cb', from: { id: 1 }, data: 'media:approve:' + ctx.lastId(), message: { message_id: 1, chat: { id: 7 } } } })]],
  ['malformed callback data', [send({ callback_query: { id: 'cb', from: { id: 1 }, data: 'media:approve:nope', message: { message_id: 1, chat: { id: Number(GROUP) } } } })]],
  ['approve twice', [send(doc('f_mp3', 'a.mp3')), click('approve'), click('approve')]],
  ['topic map keeps mapped topics and drops others', [
    send(doc('f_mp3', 'a.mp3', { msg: { message_thread_id: 12 } })),
    send(msg({ message_thread_id: 99, document: { file_id: 'f_pdf', file_unique_id: 'q', file_name: 'b.pdf' } }))
  ], { topicMap: '{"12":"audio"}' }]
];

for (const [name, steps, options] of SCENARIOS) {
  test('parity: media bot ' + name, async () => {
    const rail = canon(await runRailway(steps, options));
    const worker = canon(await runWorker(steps, options));
    if (process.env.PARITY_DEBUG) console.log('media', name, rail.calls.map((c) => c.method).join(','), rail.manifest && rail.manifest.items.map((i) => i.status).join('/'), rail.objects.length);
    assert.deepEqual(worker.calls, rail.calls);
    assert.deepEqual(worker.manifest, rail.manifest);
    assert.deepEqual(worker.objects, rail.objects);
  });
}

test('manifest offset moves past handled updates, so a rollback to polling does not replay them', async () => {
  const run = await runWorker([send(doc('f_mp3', 'a.mp3'))], {});
  const manifest = JSON.parse(Buffer.from(run.objects.get(MANIFEST)).toString('utf8'));
  assert.equal(manifest.offset, 101);
});

test('the queue applies a burst of updates one at a time without losing manifest writes', async () => {
  const tele = makeTelegram({});
  const objects = new Map();
  const rest = makeStorageRest(objects);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    await new Promise((r) => setTimeout(r, Math.random() * 5));
    return (await tele.handle(url, init)) || (await rest(url, init)) || new Response('no', { status: 500 });
  };
  try {
    const queue = new MediaBotQueue({}, workerEnv());
    const names = ['f_mp3', 'f_pdf', 'f_voice', 'f_photo'];
    const requests = names.map((file, i) => queue.fetch(new Request('https://q/update', {
      method: 'POST',
      body: JSON.stringify({ update_id: 500 + i, ...doc(file, file + '.mp3', {}) })
    })));
    await Promise.all(requests);
    const manifest = JSON.parse(Buffer.from(objects.get(MANIFEST)).toString('utf8'));
    assert.equal(manifest.items.length, 4);
    assert.equal(manifest.offset, 504);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('webhook route: wrong secret is rejected and nothing is processed', async () => {
  let queued = 0;
  const env = workerEnv({ TELEGRAM_WEBHOOK_SECRET: 'abcdefghijklmnop1234', MEDIA_BOT_QUEUE: { idFromName: () => 'id', get: () => ({ fetch: async () => { queued += 1; return new Response('ok'); } }) } });
  const url = 'https://hares.aboserag925.workers.dev/api/telegram/webhook';
  const body = JSON.stringify({ update_id: 1, message: {} });
  const bad = await handleRequest(new Request(url, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wrong' }, body }), env, fetch);
  const none = await handleRequest(new Request(url, { method: 'POST', body }), env, fetch);
  const get = await handleRequest(new Request(url, { method: 'GET', headers: { 'x-telegram-bot-api-secret-token': 'abcdefghijklmnop1234' } }), env, fetch);
  assert.deepEqual([bad.status, none.status, get.status], [403, 403, 405]);
  const good = await handleRequest(new Request(url, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'abcdefghijklmnop1234' }, body }), env, fetch, { waitUntil() {} });
  assert.equal(good.status, 200);
  assert.equal(queued, 1);
  const badBody = await handleRequest(new Request(url, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'abcdefghijklmnop1234' }, body: 'nope' }), env, fetch, { waitUntil() {} });
  assert.equal(badBody.status, 400);
});

test('webhook route: stays off (continues to Railway) until the secret and the queue binding exist', async () => {
  const url = 'https://hares.aboserag925.workers.dev/api/telegram/webhook';
  for (const env of [workerEnv(), workerEnv({ TELEGRAM_WEBHOOK_SECRET: 'abcdefghijklmnop1234' }), workerEnv({ MEDIA_BOT_QUEUE: {} })]) {
    const result = await mediaWebhookRoute(new Request(url, { method: 'POST', body: '{}' }), env, {});
    assert.equal(result, null);
  }
});

test('webhook route is off outside production', async () => {
  const env = { ...workerEnv({ TELEGRAM_WEBHOOK_SECRET: 'abcdefghijklmnop1234', MEDIA_BOT_QUEUE: {} }), DEPLOYMENT_ENV: 'preview' };
  assert.equal(await mediaWebhookRoute(new Request('https://x/api/telegram/webhook', { method: 'POST', body: '{}' }), env, {}), null);
});
