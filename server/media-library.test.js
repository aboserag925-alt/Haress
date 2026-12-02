'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createMediaLibrary } = require('./media-library');

const MANIFEST_KEY = 'library/media-index.json';

function telegramResponse(payload) {
  return {
    ok: true,
    arrayBuffer: async function () {
      return Buffer.from(JSON.stringify({ ok: true, result: payload }), 'utf8');
    }
  };
}

async function withLibrary(run, customFetch, libraryOptions) {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-media-test-'));
  const calls = [];
  const responder = customFetch || async function (url) {
    if (url.includes('/getFile')) return telegramResponse({ file_path: 'documents/lesson.mp3' });
    if (url.includes('/getChatMember')) return telegramResponse({ status: 'administrator' });
    if (url.includes('/sendMessage')) return telegramResponse({ message_id: 101 });
    if (url.includes('/answerCallbackQuery')) return telegramResponse(true);
    if (url.includes('/editMessageText')) return telegramResponse({ message_id: 101 });
    if (url.includes('/file/bot')) {
      return { ok: true, arrayBuffer: async function () { return Buffer.from('audio bytes'); } };
    }
    throw new Error('Unexpected mocked Telegram request');
  };
  const fetch = async function (url, options) {
    calls.push({ url: url, options: options });
    return responder(url, options);
  };
  const env = {
    TELEGRAM_BOT_TOKEN: 'test-token',
    TELEGRAM_MEDIA_ENABLED: 'false',
    TELEGRAM_MEDIA_GROUP_ID: '-100123'
  };
  try {
    await run({
      calls: calls,
      env: env,
      fetch: fetch,
      storageDirectory: storageDirectory,
      library: createMediaLibrary(Object.assign({
        env: env,
        fetch: fetch,
        storageDirectory: storageDirectory
      }, libraryOptions || {}))
    });
  } finally {
    await fs.rm(storageDirectory, { recursive: true, force: true });
  }
}

test('rejects local manifests with stored filenames that escape the media directory', async function () {
  await withLibrary(async function (context) {
    const id = 'a8e0c2d1-91b4-4f37-8b11-3c9e4b9e9a11';
    const manifest = {
      offset: null,
      items: [{
        id: id,
        storedName: '../../outside.mp3',
        fileName: 'lesson.mp3',
        fileUniqueId: 'telegram-unique-id',
        mimeType: 'audio/mpeg',
        kind: 'audio',
        category: 'audio',
        title: 'درس',
        status: 'approved',
        uploadedAt: '2026-11-27T12:00:00.000Z'
      }]
    };
    await fs.writeFile(
      path.join(context.storageDirectory, 'media-index.json'),
      JSON.stringify(manifest),
      'utf8'
    );
    const library = createMediaLibrary({
      env: context.env,
      fetch: context.fetch,
      storageDirectory: context.storageDirectory
    });
    await assert.rejects(library.getApprovedFile(id), /Invalid media library index/);
  });
});

test('stores group uploads privately until an administrator approves them', async function () {
  await withLibrary(async function (context) {
    await context.library.processUpdate({
      update_id: 1,
      message: {
        chat: { id: -100123 },
        date: 1793500000,
        caption: 'درس الخميس #كتب',
        document: {
          file_id: 'telegram-file-id',
          file_unique_id: 'telegram-unique-id',
          file_name: 'lesson.mp3',
          mime_type: 'audio/mpeg',
          file_size: 11
        }
      }
    });
    assert.deepEqual(await context.library.listApproved(), []);
    assert.deepEqual(await context.library.listApproved(), []);

    const storedIndex = JSON.parse(await fs.readFile(
      path.join(context.storageDirectory, 'media-index.json'),
      'utf8'
    ));
    const pending = storedIndex.items[0];
    assert.equal(pending.status, 'pending');
    assert.equal(pending.title, 'درس الخميس');
    assert.equal(pending.category, 'books');

    const approvalRequest = context.calls.find(function (call) {
      return call.url.includes('/sendMessage');
    });
    const approvalPayload = JSON.parse(approvalRequest.options.body);
    const approvalData = approvalPayload.reply_markup.inline_keyboard[0][0].callback_data;
    await context.library.processUpdate({
      update_id: 2,
      callback_query: {
        id: 'callback-id',
        data: approvalData,
        from: { id: 7 },
        message: { message_id: 101, chat: { id: -100123 } }
      }
    });

    const published = await context.library.listApproved();
    assert.equal(published.length, 1);
    assert.equal(published[0].title, 'درس الخميس');
    assert.equal(published[0].category, 'books');
    const file = await context.library.getApprovedFile(published[0].id);
    assert.equal(file.item.mimeType, 'audio/mpeg');
    assert.equal(file.data.toString('utf8'), 'audio bytes');

    const restarted = createMediaLibrary({
      env: context.env,
      fetch: context.fetch,
      storageDirectory: context.storageDirectory
    });
    assert.equal((await restarted.listApproved()).length, 1);
  });
});

test('rejects approval actions from non-administrators', async function () {
  await withLibrary(async function (context) {
    await context.library.processUpdate({
      update_id: 1,
      message: {
        chat: { id: -100123 },
        caption: 'درس جديد',
        document: {
          file_id: 'telegram-file-id',
          file_unique_id: 'telegram-unique-id',
          file_name: 'lesson.mp3',
          file_size: 11
        }
      }
    });
    const index = JSON.parse(await fs.readFile(
      path.join(context.storageDirectory, 'media-index.json'),
      'utf8'
    ));
    const message = context.calls.find(function (call) {
      return call.url.includes('/sendMessage');
    });
    const payload = JSON.parse(message.options.body);
    const callbackData = payload.reply_markup.inline_keyboard[0][0].callback_data;
    context.fetch = async function (url) {
      context.calls.push({ url: url });
      if (url.includes('/getChatMember')) return telegramResponse({ status: 'member' });
      if (url.includes('/answerCallbackQuery')) return telegramResponse(true);
      throw new Error('Unexpected mocked Telegram request');
    };
    const library = createMediaLibrary({
      env: context.env,
      fetch: context.fetch,
      storageDirectory: context.storageDirectory
    });
    await library.processUpdate({
      update_id: 2,
      callback_query: {
        id: 'callback-id',
        data: callbackData,
        from: { id: 8 },
        message: { message_id: 101, chat: { id: -100123 } }
      }
    });
    assert.equal(index.items[0].status, 'pending');
    assert.deepEqual(await library.listApproved(), []);
  });
});

test('allows an administrator to remove an approved file from the public library', async function () {
  await withLibrary(async function (context) {
    await context.library.processUpdate({
      update_id: 1,
      message: {
        chat: { id: -100123 },
        from: { id: 7 },
        caption: 'درس جديد',
        document: {
          file_id: 'telegram-file-id',
          file_unique_id: 'telegram-unique-id',
          file_name: 'lesson.mp3',
          file_size: 11
        }
      }
    });
    const approvalMessage = context.calls.find(function (call) {
      return call.url.includes('/sendMessage');
    });
    const approvalPayload = JSON.parse(approvalMessage.options.body);
    await context.library.processUpdate({
      update_id: 2,
      callback_query: {
        id: 'callback-id',
        data: approvalPayload.reply_markup.inline_keyboard[0][0].callback_data,
        from: { id: 7 },
        message: { message_id: 101, chat: { id: -100123 } }
      }
    });
    const item = (await context.library.listApproved())[0];

    await context.library.processUpdate({
      update_id: 3,
      message: {
        chat: { id: -100123 },
        from: { id: 7 },
        text: '/media-remove ' + item.id
      }
    });

    assert.deepEqual(await context.library.listApproved(), []);
    await assert.rejects(fs.access(path.join(context.storageDirectory, 'media', item.id + '.mp3')));
  });
});

test('does not contact Telegram when media intake is disabled', async function () {
  await withLibrary(async function (context) {
    await context.library.start();
    assert.equal(context.calls.length, 0);
  });
});

test('stops Telegram long polling immediately during graceful shutdown', async function () {
  let pollStarted = false;
  await withLibrary(async function (context) {
    context.env.TELEGRAM_MEDIA_ENABLED = 'true';
    context.fetch = async function (url, options) {
      context.calls.push({ url: url, options: options });
      if (!url.includes('/getUpdates')) throw new Error('Unexpected Telegram request');
      pollStarted = true;
      return new Promise(function (resolve, reject) {
        options.signal.addEventListener('abort', function () {
          const error = new Error('Polling aborted for shutdown.');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    };
    context.library = createMediaLibrary({
      env: context.env,
      fetch: context.fetch,
      storageDirectory: context.storageDirectory
    });
    await context.library.start();
    assert.equal(pollStarted, true);
    await context.library.stop();
    assert.equal(context.calls.filter(function (call) {
      return call.url.includes('/getUpdates');
    }).length, 1);
  });
});

test('starting Telegram media intake twice does not create duplicate pollers', async function () {
  await withLibrary(async function (context) {
    context.env.TELEGRAM_MEDIA_ENABLED = 'true';
    let pollCalls = 0;
    context.fetch = async function (url, options) {
      context.calls.push({ url: url, options: options });
      if (!url.includes('/getUpdates')) throw new Error('Unexpected Telegram request');
      pollCalls += 1;
      return new Promise(function (resolve, reject) {
        options.signal.addEventListener('abort', function () {
          const error = new Error('Polling aborted for shutdown.');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    };
    context.library = createMediaLibrary({
      env: context.env,
      fetch: context.fetch,
      storageDirectory: context.storageDirectory
    });
    await context.library.start();
    await context.library.start();
    assert.equal(pollCalls, 1);
    await context.library.stop();
  });
});

test('concurrent starts share one initialization and one Telegram poller', async function () {
  let releaseInitialization;
  let initializationCalls = 0;
  let pollCalls = 0;
  const initializationGate = new Promise(function (resolve) { releaseInitialization = resolve; });
  await withLibrary(async function (context) {
    context.env.TELEGRAM_MEDIA_ENABLED = 'true';
    const first = context.library.start();
    const second = context.library.start();
    await Promise.resolve();
    assert.equal(initializationCalls, 1);
    releaseInitialization();
    await Promise.all([first, second]);
    await new Promise(function (resolve) { setImmediate(resolve); });
    assert.equal(pollCalls, 1);
    await context.library.stop();
  }, async function (url, options) {
    if (!url.includes('/getUpdates')) throw new Error('Unexpected Telegram request');
    pollCalls += 1;
    return new Promise(function (resolve, reject) {
      options.signal.addEventListener('abort', function () {
        const error = new Error('Polling aborted for shutdown.');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    });
  }, {
    initialize: async function () {
      initializationCalls += 1;
      await initializationGate;
    }
  });
});

test('shutdown during initialization prevents Telegram polling from starting', async function () {
  let releaseInitialization;
  let initializationCalls = 0;
  let pollCalls = 0;
  const initializationGate = new Promise(function (resolve) { releaseInitialization = resolve; });
  await withLibrary(async function (context) {
    context.env.TELEGRAM_MEDIA_ENABLED = 'true';
    const starting = context.library.start();
    await Promise.resolve();
    const stopping = context.library.stop();
    releaseInitialization();
    await Promise.all([starting, stopping]);
    assert.equal(pollCalls, 0);
    await context.library.stop();
  }, async function (url) {
    if (url.includes('/getUpdates')) pollCalls += 1;
    throw new Error('Telegram must not be contacted after shutdown.');
  }, {
    initialize: async function () {
      initializationCalls += 1;
      await initializationGate;
    }
  });
  assert.equal(initializationCalls, 1);
});

test('STORAGE_DIRECTORY: explicit options.storageDirectory takes highest precedence', async function () {
  const explicitDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-storage-explicit-'));
  const envDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-storage-env-'));
  try {
    const library = createMediaLibrary({
      env: { STORAGE_DIRECTORY: envDir, TELEGRAM_MEDIA_ENABLED: 'false' },
      fetch: async function () { throw new Error('Unexpected Telegram request'); },
      storageDirectory: explicitDir
    });
    assert.deepEqual(await library.listApproved(), []); // initialize + save creates index
    await fs.access(path.join(explicitDir, 'media-index.json'));
    await assert.rejects(fs.access(path.join(envDir, 'media-index.json')), { code: 'ENOENT' });
  } finally {
    await fs.rm(explicitDir, { recursive: true, force: true });
    await fs.rm(envDir, { recursive: true, force: true });
  }
});

test('STORAGE_DIRECTORY: options.env.STORAGE_DIRECTORY is used when option omitted', async function () {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-storage-opt-env-'));
  try {
    const library = createMediaLibrary({
      env: { STORAGE_DIRECTORY: storageDirectory, TELEGRAM_MEDIA_ENABLED: 'false' },
      fetch: async function () { throw new Error('Unexpected Telegram request'); }
    });
    assert.deepEqual(await library.listApproved(), []);
    await fs.access(path.join(storageDirectory, 'media-index.json'));
    const restarted = createMediaLibrary({
      env: { STORAGE_DIRECTORY: storageDirectory, TELEGRAM_MEDIA_ENABLED: 'false' },
      fetch: async function () { throw new Error('Unexpected Telegram request'); }
    });
    assert.deepEqual(await restarted.listApproved(), []);
  } finally {
    await fs.rm(storageDirectory, { recursive: true, force: true });
  }
});

test('STORAGE_DIRECTORY: process.env.STORAGE_DIRECTORY works when options.env omitted', async function () {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-storage-process-'));
  const previous = process.env.STORAGE_DIRECTORY;
  process.env.STORAGE_DIRECTORY = storageDirectory;
  try {
    const library = createMediaLibrary({
      fetch: async function () { throw new Error('Unexpected Telegram request'); }
    });
    assert.deepEqual(await library.listApproved(), []);
    await fs.access(path.join(storageDirectory, 'media-index.json'));
  } finally {
    if (previous === undefined) delete process.env.STORAGE_DIRECTORY;
    else process.env.STORAGE_DIRECTORY = previous;
    await fs.rm(storageDirectory, { recursive: true, force: true });
  }
});

test('STORAGE_DIRECTORY: default storage/ behavior remains backward compatible', async function () {
  const previous = process.env.STORAGE_DIRECTORY;
  delete process.env.STORAGE_DIRECTORY;
  try {
    const library = createMediaLibrary({
      env: { TELEGRAM_MEDIA_ENABLED: 'false' },
      fetch: async function () { throw new Error('Unexpected Telegram request'); }
    });
    assert.deepEqual(await library.listApproved(), []);
    await fs.access(path.join(__dirname, '..', 'storage', 'media-index.json'));
  } finally {
    if (previous === undefined) delete process.env.STORAGE_DIRECTORY;
    else process.env.STORAGE_DIRECTORY = previous;
  }
});

test('STORAGE_DIRECTORY: blank or whitespace-only value falls back safely', async function () {
  const previous = process.env.STORAGE_DIRECTORY;
  delete process.env.STORAGE_DIRECTORY;
  try {
    const library = createMediaLibrary({
      env: { STORAGE_DIRECTORY: '   ', TELEGRAM_MEDIA_ENABLED: 'false' },
      fetch: async function () { throw new Error('Unexpected Telegram request'); }
    });
    assert.deepEqual(await library.listApproved(), []);
    await fs.access(path.join(__dirname, '..', 'storage', 'media-index.json'));
    await assert.rejects(fs.access(path.join(process.cwd(), '   ')), function (error) {
      return error && error.code === 'ENOENT';
    });
  } finally {
    if (previous === undefined) delete process.env.STORAGE_DIRECTORY;
    else process.env.STORAGE_DIRECTORY = previous;
  }
});

test('STORAGE_DIRECTORY: invalid/unwritable path fails clearly and safely', async function () {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-storage-bad-'));
  const blocker = path.join(parent, 'not-a-directory');
  await fs.writeFile(blocker, 'x', 'utf8');
  try {
    const library = createMediaLibrary({
      env: { TELEGRAM_MEDIA_ENABLED: 'false' },
      fetch: async function () { throw new Error('Unexpected Telegram request'); },
      storageDirectory: path.join(blocker, 'child')
    });
    await assert.rejects(library.listApproved(), function (error) {
      return error && (error.code === 'ENOTDIR' || error.code === 'EEXIST' || error.code === 'ENOENT');
    });
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('Supabase storage: upload verifies via injected MemoryStore', async function () {
  const { MemoryStore: MS } = require('./media-storage');
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-sb-test-'));
  const storage = new MS();
  const fetch = async function (url) {
    if (url.includes('/getFile')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { file_path: 'documents/lesson.mp3' } })) };
    if (url.includes('/getChatMember')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { status: 'administrator' } })) };
    if (url.includes('/sendMessage')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { message_id: 101 } })) };
    if (url.includes('/answerCallbackQuery')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: true })) };
    if (url.includes('/editMessageText')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { message_id: 101 } })) };
    if (url.includes('/file/bot')) return { ok: true, arrayBuffer: async () => Buffer.from('audio bytes') };
    throw new Error('Unexpected');
  };
  const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_MEDIA_ENABLED: 'false', TELEGRAM_MEDIA_GROUP_ID: '-100123' };
  try {
    const library = createMediaLibrary({ env: env, fetch: fetch, storageDirectory: storageDirectory, storage: storage });
    await library.processUpdate({ update_id: 1, message: { chat: { id: -100123 }, date: 1793500000, caption: 'درس الخميس #كتب', document: { file_id: 'a', file_unique_id: 'u', file_name: 'lesson.mp3', mime_type: 'audio/mpeg', file_size: 11 } } });
    const keys = await storage.listKeys('');
    assert.equal(keys.length, 2);
    assert.ok(keys.includes(MANIFEST_KEY));
    const fileKey = keys.find(function (key) { return key !== MANIFEST_KEY; });
    assert.ok(fileKey.startsWith('library/audio/'));
    assert.ok(fileKey.endsWith('lesson.mp3'));
    const id = fileKey.split('/')[2];
    assert.match(id, /^[0-9a-f-]{36}$/i);
    await library.processUpdate({ update_id: 2, callback_query: { id: 'cb', data: 'media:approve:' + id, from: { id: 7 }, message: { message_id: 101, chat: { id: -100123 } } } });
    assert.equal((await library.listApproved()).length, 1);
    const f = await library.getApprovedFile(id);
    assert.equal(f.data.toString('utf8'), 'audio bytes');
    assert.deepEqual(await storage.listKeys(''), keys);
    const restarted = createMediaLibrary({ env: env, fetch: fetch, storageDirectory: storageDirectory, storage: storage });
    assert.equal((await restarted.listApproved()).length, 1);
  } finally {
    await fs.rm(storageDirectory, { recursive: true, force: true });
  }
});

test('Supabase storage: reject deletes remote object', async function () {
  const { MemoryStore: MS } = require('./media-storage');
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-sb-del-'));
  const storage = new MS();
  const fetch = async function (url) {
    if (url.includes('/getFile')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { file_path: 'documents/lesson.mp3' } })) };
    if (url.includes('/getChatMember')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { status: 'administrator' } })) };
    if (url.includes('/sendMessage')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { message_id: 101 } })) };
    if (url.includes('/answerCallbackQuery')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: true })) };
    if (url.includes('/editMessageText')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { message_id: 101 } })) };
    if (url.includes('/file/bot')) return { ok: true, arrayBuffer: async () => Buffer.from('audio bytes') };
    throw new Error('Unexpected');
  };
  const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_MEDIA_ENABLED: 'false', TELEGRAM_MEDIA_GROUP_ID: '-100123' };
  try {
    const library = createMediaLibrary({ env: env, fetch: fetch, storageDirectory: storageDirectory, storage: storage });
    await library.processUpdate({ update_id: 1, message: { chat: { id: -100123 }, caption: 'درس جديد', document: { file_id: 'a', file_unique_id: 'u', file_name: 'lesson.mp3', file_size: 11 } } });
    // after fix, Supabase mode does not write media-index.json locally
    await assert.rejects(fs.readFile(path.join(storageDirectory, 'media-index.json'), 'utf8'), { code: 'ENOENT' });
    const keys = await storage.listKeys('');
    assert.equal(keys.length, 2);
    assert.ok(keys.includes(MANIFEST_KEY));
    const fileKey = keys.find(function (key) { return key !== MANIFEST_KEY; });
    const id = fileKey.split('/')[2];
    assert.match(id, /^[0-9a-f-]{36}$/i);
    // Reject removes the media object but retains the durable manifest.
    await library.processUpdate({ update_id: 2, callback_query: { id: 'cb', data: 'media:reject:' + id, from: { id: 7 }, message: { message_id: 101, chat: { id: -100123 } } } });
    assert.deepEqual(await storage.listKeys(''), [MANIFEST_KEY]);
    const restarted = createMediaLibrary({ env: env, fetch: fetch, storageDirectory: storageDirectory, storage: storage });
    assert.deepEqual(await restarted.listApproved(), []);
  } finally {
    await fs.rm(storageDirectory, { recursive: true, force: true });
  }
});

test('Supabase storage: listApproved works without local index file', async function () {
  const { MemoryStore: MS } = require('./media-storage');
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-sb-nofile-'));
  const storage = new MS();
  const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_MEDIA_ENABLED: 'false', TELEGRAM_MEDIA_GROUP_ID: '-100123' };
  const fetch = async function () { throw new Error('no telegram'); };
  try {
    const library = createMediaLibrary({ env: env, fetch: fetch, storageDirectory: storageDirectory, storage: storage });
    assert.deepEqual(await library.listApproved(), []);
    // The durable empty manifest lives in remote storage; no local writes are required.
    assert.deepEqual(await storage.listKeys(''), [MANIFEST_KEY]);
    assert.deepEqual(await fs.readdir(storageDirectory), []);
  } finally {
    await fs.rm(storageDirectory, { recursive: true, force: true });
  }
});

// Regression (Railway EACCES): in remote mode the library must not touch the
// local storage directory at all. Point storageDirectory at a path that cannot
// be used as a directory (an existing file). If initialize()/save() tried
// fs.mkdir/writeFile here it would throw EEXIST/ENOTDIR/EACCES and break
// GET /api/library (500 in Railway where the volume root is owned by root
// and the app runs as node). In remote mode listApproved/processUpdate must
// succeed without any filesystem access.
test('Supabase storage: works when storage directory is unwritable (Railway EACCES)', async function () {
  const { MemoryStore: MS } = require('./media-storage');
  // A file, not a directory: fs.mkdir(filePath) would fail with EEXIST/ENOTDIR.
  // Using a file (instead of chmod 555) keeps the test portable to Windows
  // and to CI running as root, where read-only perms alone are not reliable.
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ahl-sb-eacces-'));
  const notAValidDirectory = path.join(tmpDir, 'not-a-directory');
  await fs.writeFile(notAValidDirectory, 'blocking file', 'utf8');
  const storage = new MS();
  const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_MEDIA_ENABLED: 'false', TELEGRAM_MEDIA_GROUP_ID: '-100123' };
  const fetch = async function (url) {
    if (url.includes('/getFile')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { file_path: 'documents/lesson.mp3' } })) };
    if (url.includes('/getChatMember')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { status: 'administrator' } })) };
    if (url.includes('/sendMessage')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { message_id: 101 } })) };
    if (url.includes('/answerCallbackQuery')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: true })) };
    if (url.includes('/editMessageText')) return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ ok: true, result: { message_id: 101 } })) };
    if (url.includes('/file/bot')) return { ok: true, arrayBuffer: async () => Buffer.from('audio bytes') };
    throw new Error('Unexpected');
  };
  try {
    const library = createMediaLibrary({ env: env, fetch: fetch, storageDirectory: notAValidDirectory, storage: storage });
    // listApproved must resolve (GET /api/library -> 200, not 500)
    assert.deepEqual(await library.listApproved(), []);
    // processUpdate (upload path via storeFile/save) must not touch the fs either
    await library.processUpdate({ update_id: 1, message: { chat: { id: -100123 }, date: 1793500000, caption: 'درس الخميس #كتب', document: { file_id: 'a', file_unique_id: 'u', file_name: 'lesson.mp3', mime_type: 'audio/mpeg', file_size: 11 } } });
    const keys = await storage.listKeys('');
    assert.equal(keys.length, 2);
    assert.ok(keys.includes(MANIFEST_KEY));
    const fileKey = keys.find(function (key) { return key !== MANIFEST_KEY; });
    assert.ok(fileKey.startsWith('library/audio/'));
    assert.ok(fileKey.endsWith('lesson.mp3'));
    const id = fileKey.split('/')[2];
    await library.processUpdate({ update_id: 2, callback_query: { id: 'cb', data: 'media:approve:' + id, from: { id: 7 }, message: { message_id: 101, chat: { id: -100123 } } } });
    assert.equal((await library.listApproved()).length, 1);
    const f = await library.getApprovedFile(id);
    assert.equal(f.data.toString('utf8'), 'audio bytes');
    // The blocking file must remain untouched and no media-index.json may appear
    assert.equal(await fs.readFile(notAValidDirectory, 'utf8'), 'blocking file');
    await assert.rejects(fs.readFile(path.join(notAValidDirectory, 'media-index.json'), 'utf8'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('a failing update is skipped and later updates are still processed', async function () {
  await withLibrary(async function (context) {
    const good = { update_id: 11, message: { chat: { id: -100123 }, date: 1793500000, document: {
      file_id: 'ok', file_unique_id: 'ok', file_name: 'a.pdf', mime_type: 'application/pdf', file_size: 11 } } };
    const bad = { update_id: 10, message: { chat: { id: -100123 }, get document() { throw new Error('boom'); } } };
    await context.library.processBatch([bad, good], true);
    const index = JSON.parse(await fs.readFile(path.join(context.storageDirectory, 'media-index.json'), 'utf8'));
    assert.equal(index.items.length, 1);
    assert.equal(index.offset, 12);
  });
});

function forumMessage(threadId, extra) {
  return Object.assign({
    chat: { id: -100123 },
    date: 1793500000,
    message_thread_id: threadId,
    is_topic_message: !!threadId,
    document: {
      file_id: 'f-' + threadId,
      file_unique_id: 'u-' + threadId,
      file_name: 'book.pdf',
      mime_type: 'application/pdf',
      file_size: 11
    }
  }, extra || {});
}

test('forum topic map: topic decides category, unmapped topics are ignored, replies stay in the topic', async function () {
  const topicMap = { 12: 'audio', 15: 'books' };
  await withLibrary(async function (context) {
    // unmapped topic (e.g. links/chat): nothing stored, nothing sent
    await context.library.processUpdate({ update_id: 1, message: forumMessage(99) });
    assert.equal(context.calls.filter(function (c) { return c.url.includes('/sendMessage'); }).length, 0);

    // mapped topic 15 -> books, review message goes back into topic 15
    await context.library.processUpdate({ update_id: 2, message: forumMessage(15) });
    // mapped topic 12 -> audio even though the file is a pdf
    await context.library.processUpdate({ update_id: 3, message: forumMessage(12) });
    // caption hashtag still wins over the topic
    await context.library.processUpdate({ update_id: 4, message: forumMessage(15, { caption: 'x #صوتيات', document: {
      file_id: 'f-c', file_unique_id: 'u-c', file_name: 'c.pdf', mime_type: 'application/pdf', file_size: 11 } }) });

    const index = JSON.parse(await fs.readFile(path.join(context.storageDirectory, 'media-index.json'), 'utf8'));
    assert.deepEqual(index.items.map(function (i) { return i.category; }), ['books', 'audio', 'audio']);

    const sends = context.calls.filter(function (c) { return c.url.includes('/sendMessage'); })
      .map(function (c) { return JSON.parse(c.options.body); });
    assert.deepEqual(sends.map(function (m) { return m.message_thread_id; }), [15, 12, 15]);
  }, undefined, { topicMap: topicMap });
});

test('without a topic map the library behaves as before (no thread filter)', async function () {
  await withLibrary(async function (context) {
    await context.library.processUpdate({ update_id: 1, message: forumMessage(99) });
    const index = JSON.parse(await fs.readFile(path.join(context.storageDirectory, 'media-index.json'), 'utf8'));
    assert.equal(index.items.length, 1);
    assert.equal(index.items[0].category, 'books');
  });
});
