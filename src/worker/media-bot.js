'use strict';

/**
 * Telegram media bot on the Cloudflare Worker (webhook mode).
 *
 * Port of the polling loop in server/media-library.js. Railway used getUpdates in a long-running
 * Node process; a Worker cannot do that, so Telegram pushes each update to
 *   POST /api/telegram/webhook
 * (checked with the X-Telegram-Bot-Api-Secret-Token header) and a single Durable Object
 * (MediaBotQueue) applies the updates one at a time. One writer is what keeps the manifest
 * library/media-index.json safe when the sheikh forwards many files at once.
 *
 * The update handling (receive file, review buttons, approve, reject, /media-remove) copies
 * server/media-library.js step for step: same limits, same Arabic messages, same manifest
 * format, same storage keys. The route returns null (request continues to Railway) unless
 * TELEGRAM_WEBHOOK_SECRET is set and the Durable Object binding exists.
 *
 * Registering the webhook is NOT done by this code. See scripts/telegram-webhook.mjs.
 */

import { buildObjectKey, isValidManifest } from './public-api.js';
import { handleQuestionReply, isQuestionReply } from './question-replies.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MANIFEST_KEY = 'library/media-index.json';
const MAX_LIBRARY_ITEMS = 500;
export const WEBHOOK_PATH = '/api/telegram/webhook';
const WEBHOOK_WAIT_MS = 20000;

const CATEGORY_NAMES = {
  audio: 'صوتيات',
  video: 'فيديو',
  books: 'كتب',
  images: 'صور',
  other: 'مواد أخرى'
};
const TYPES = {
  '.aac': { mimeType: 'audio/aac', kind: 'audio', category: 'audio' },
  '.epub': { mimeType: 'application/epub+zip', kind: 'document', category: 'books' },
  '.flac': { mimeType: 'audio/flac', kind: 'audio', category: 'audio' },
  '.jpeg': { mimeType: 'image/jpeg', kind: 'image', category: 'images' },
  '.jpg': { mimeType: 'image/jpeg', kind: 'image', category: 'images' },
  '.m4a': { mimeType: 'audio/mp4', kind: 'audio', category: 'audio' },
  '.m4v': { mimeType: 'video/mp4', kind: 'video', category: 'video' },
  '.mp3': { mimeType: 'audio/mpeg', kind: 'audio', category: 'audio' },
  '.mp4': { mimeType: 'video/mp4', kind: 'video', category: 'video' },
  '.oga': { mimeType: 'audio/ogg', kind: 'audio', category: 'audio' },
  '.ogg': { mimeType: 'audio/ogg', kind: 'audio', category: 'audio' },
  '.opus': { mimeType: 'audio/ogg', kind: 'audio', category: 'audio' },
  '.pdf': { mimeType: 'application/pdf', kind: 'document', category: 'books' },
  '.png': { mimeType: 'image/png', kind: 'image', category: 'images' },
  '.txt': { mimeType: 'text/plain', kind: 'document', category: 'books' },
  '.wav': { mimeType: 'audio/wav', kind: 'audio', category: 'audio' },
  '.webm': { mimeType: 'video/webm', kind: 'video', category: 'video' },
  '.webp': { mimeType: 'image/webp', kind: 'image', category: 'images' }
};
const MIME_EXTENSIONS = {
  'audio/aac': '.aac', 'audio/flac': '.flac', 'audio/mp4': '.m4a', 'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg', 'audio/wav': '.wav', 'image/jpeg': '.jpg', 'image/png': '.png',
  'image/webp': '.webp', 'video/mp4': '.mp4', 'video/webm': '.webm'
};

// Same as path.extname for the file names Telegram sends.
function extname(name) {
  const base = String(name || '').split('/').pop();
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot);
}

function categoryFromCaption(caption, fallback) {
  if (/(?:^|\s)#(?:صوتيات|صوت|audio)(?=$|\s)/iu.test(caption)) return 'audio';
  if (/(?:^|\s)#(?:فيديو|مرئي|video)(?=$|\s)/iu.test(caption)) return 'video';
  if (/(?:^|\s)#(?:كتب|كتاب|books?)(?=$|\s)/iu.test(caption)) return 'books';
  if (/(?:^|\s)#(?:صور|image|photos?)(?=$|\s)/iu.test(caption)) return 'images';
  if (/(?:^|\s)#(?:أخرى|اخرى|other)(?=$|\s)/iu.test(caption)) return 'other';
  return fallback;
}

function parseTopicMap(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const valid = new Set(['audio', 'video', 'books', 'images', 'other']);
  const map = {};
  for (const key of Object.keys(parsed)) {
    if (valid.has(parsed[key]) && /^(\d+|general)$/.test(key)) map[key] = parsed[key];
  }
  return Object.keys(map).length ? map : null;
}

function cleanTitle(caption, fileName) {
  const withoutTags = caption.replace(/#[\p{L}\d_]+/gu, '').replace(/\s+/g, ' ').trim();
  const ext = extname(fileName);
  const fallback = String(fileName).slice(0, String(fileName).length - ext.length).replace(/[_-]+/g, ' ').trim();
  return (withoutTags || fallback || 'ملف من المجموعة').slice(0, 120);
}

function getAttachment(message) {
  const file = message.document || message.audio || message.video || message.voice ||
    message.video_note || message.animation ||
    (message.photo && message.photo[message.photo.length - 1]);
  if (!file) return null;
  const hintedExtension = file.file_name ? extname(file.file_name).toLowerCase() : '';
  const extension = hintedExtension ||
    (message.voice ? '.ogg' : message.video_note ? '.mp4' : message.photo ? '.jpg' : '') ||
    (MIME_EXTENSIONS[file.mime_type] || '');
  const type = TYPES[extension];
  if (!type || !file.file_id || !file.file_unique_id) return null;
  const fileName = (file.file_name || ('telegram-file' + extension))
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, 180) || ('telegram-file' + extension);
  return { file, extension, fileName, mimeType: type.mimeType, kind: type.kind, defaultCategory: type.category };
}

function cleanValue(value) {
  return String(value == null ? '' : value).replace(/[\uFEFF\u200B\s]/g, '');
}

/**
 * Supabase Storage access for the bucket, same keys as server/media-storage.js.
 */
function createStorage(env, fetchImpl) {
  const base = cleanValue(env.SUPABASE_URL).replace(/\/+$/, '');
  const key = cleanValue(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!base || !key) return null;
  let origin;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
    origin = parsed.origin;
  } catch {
    return null;
  }
  const bucketRaw = cleanValue(env.SUPABASE_STORAGE_BUCKET) || 'haress-media';
  const bucket = /^[A-Za-z0-9._-]{1,80}$/.test(bucketRaw) ? bucketRaw : 'haress-media';
  const objectUrl = (objectKey) => origin + '/storage/v1/object/' + bucket + '/' + encodeURIComponent(objectKey).replace(/%2F/g, '/');
  const auth = { apikey: key, Authorization: 'Bearer ' + key };
  return {
    async get(objectKey) {
      const res = await fetchImpl(objectUrl(objectKey), { headers: auth });
      if (res.status === 404) return null;
      if (res.status === 400) {
        let errorBody = null;
        try { errorBody = await res.json(); } catch { /* keep failure */ }
        const code = errorBody && (errorBody.code || errorBody.error);
        const status = errorBody && Number(errorBody.statusCode || errorBody.httpStatusCode);
        if (code === 'not_found' || code === 'NoSuchKey' || status === 404) return null;
        throw new Error('Supabase storage 400');
      }
      if (!res.ok) throw new Error('Supabase storage ' + res.status);
      return new Uint8Array(await res.arrayBuffer());
    },
    async put(objectKey, data, contentType, upsert) {
      const res = await fetchImpl(objectUrl(objectKey), {
        method: 'POST',
        headers: { ...auth, 'Content-Type': contentType || 'application/octet-stream', 'x-upsert': upsert ? 'true' : 'false' },
        body: data
      });
      if (!res.ok) throw new Error('Supabase storage ' + res.status);
    },
    // Size check without downloading the object again: a one-byte range read returns the total in Content-Range.
    async size(objectKey) {
      const res = await fetchImpl(objectUrl(objectKey), { headers: { ...auth, Range: 'bytes=0-0' } });
      if (res.status === 404) return null;
      if (!res.ok && res.status !== 206) throw new Error('Supabase storage ' + res.status);
      const range = res.headers.get('content-range') || '';
      const total = range.match(/\/(\d+)$/);
      if (total) return Number(total[1]);
      return new Uint8Array(await res.arrayBuffer()).length;
    },
    async remove(objectKey) {
      const res = await fetchImpl(origin + '/storage/v1/object/' + bucket, {
        method: 'DELETE',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [objectKey] })
      });
      if (!res.ok) throw new Error('Supabase storage ' + res.status);
    }
  };
}

/** Byte-for-byte comparison of two stored manifest bodies (null = the object is absent). */
function bytesEqual(left, right) {
  if (!left || !right) return !left && !right;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
  return true;
}

/** The index stored at `bytes`, validated; the absent object reads as an empty index. */
function parseStoredManifest(bytes) {
  if (!bytes) return { offset: null, items: [] };
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('Invalid remote media library index.');
  }
  if (!isValidManifest(manifest)) throw new Error('Invalid remote media library index.');
  return manifest;
}

/**
 * Three-way merge of the item list, keyed by id: `base` is the index this update started from,
 * `ours` is that index with this update's changes applied, `theirs` is what another writer stored
 * meanwhile (a rebuild). Their entries are kept, our additions are appended, our status changes
 * win over theirs for the same entry, and our removals stay removed.
 */
function mergeManifestItems(base, ours, theirs) {
  const baseById = new Map(base.map((entry) => [entry.id, entry]));
  const oursById = new Map(ours.map((entry) => [entry.id, entry]));
  const theirsById = new Map(theirs.map((entry) => [entry.id, entry]));
  const merged = [];
  for (const entry of theirs) {
    const mine = oursById.get(entry.id);
    const wasInBase = baseById.has(entry.id);
    if (!mine) {
      // Removed by this update, or added by the other writer.
      if (!wasInBase) merged.push(entry);
      continue;
    }
    const changedHere = wasInBase && JSON.stringify(mine) !== JSON.stringify(baseById.get(entry.id));
    merged.push(changedHere ? mine : entry);
  }
  for (const entry of ours) {
    if (!theirsById.has(entry.id) && !baseById.has(entry.id)) merged.push(entry);
  }
  return merged;
}

/**
 * Handles one Telegram update against the manifest in Supabase Storage.
 * Not safe to run twice at once: MediaBotQueue serialises calls.
 */
export async function processMediaUpdate(update, env, fetchImpl) {
  const botToken = cleanValue(env.TELEGRAM_BOT_TOKEN);
  const mediaGroupId = cleanValue(env.TELEGRAM_MEDIA_GROUP_ID || env.TELEGRAM_CHAT_ID);
  const storage = createStorage(env, fetchImpl);
  if (!botToken || !mediaGroupId || !storage) throw new Error('Telegram media is not configured.');
  const topicMap = parseTopicMap(env.TELEGRAM_MEDIA_TOPIC_MAP);

  const threadKey = (message) => (message && message.message_thread_id ? String(message.message_thread_id) : 'general');
  const threadExtra = (message) => (message && message.message_thread_id ? { message_thread_id: message.message_thread_id } : {});

  let items = [];
  let offset = null;
  // آخر بايتات مقروءة من المانيفست: هي مصدر النسخة الاحتياطية قبل أي كتابة.
  let manifestBytes = null;
  // القراءة تمّت: إما الملف موجود واتقرأ، أو الملف غائب فعلًا (404).
  // أي فشل تاني (شبكة، 5xx، جسم مش JSON) بيرفع الخطأ ومش بيتعامل كـ«مفيش فهرس».
  let manifestRead = false;
  let loadedItemCount = 0;

  async function load() {
    // storage.get بترجع null للملف الغائب فعلًا، وبترفع الخطأ لفشل القراءة المؤقت.
    const stored = await storage.get(MANIFEST_KEY);
    manifestRead = true;
    if (!stored) return;
    const manifest = parseStoredManifest(stored);
    manifestBytes = stored;
    items = manifest.items;
    // عدد العناصر اللي كانت محفوظة وقت القراءة: هو المرجع الوحيد لحماية «فهرس فاضي فوق فهرس فيه عناصر».
    // التراجع المقصود (رفض ملف لسه مااتحفظش) مش بيتأثر بيه.
    loadedItemCount = items.length;
    offset = manifest.offset === undefined ? null : manifest.offset;
  }

  // نسخة احتياطية واحدة لكل يوم، باسم فيه التاريخ، تُكتب قبل أول تعديل في اليوم.
  function backupKey(now) {
    const day = new Date(now === undefined ? Date.now() : now).toISOString().slice(0, 10);
    return MANIFEST_KEY.replace(/\.json$/, '') + '.backup-' + day + '.json';
  }

  async function save() {
    if (!manifestRead) throw new Error('Refusing to write the media index after a failed read.');
    if (items.length === 0 && loadedItemCount > 0) {
      throw new Error('Refusing to overwrite a non-empty media index with an empty one.');
    }
    // A rebuild (or any other writer) can change the index while this update is being applied, and
    // this write is a full replace: re-read the stored copy first and merge instead of writing the
    // copy this update started from, which would silently drop whatever landed meanwhile.
    let latest = null;
    try {
      latest = await storage.get(MANIFEST_KEY);
    } catch {
      throw new Error('Refusing to write the media index: re-reading it failed.');
    }
    if (latest && !bytesEqual(latest, manifestBytes)) {
      const fresh = parseStoredManifest(latest);
      items = mergeManifestItems(parseStoredManifest(manifestBytes).items, items, fresh.items);
      offset = fresh.offset === undefined ? null : fresh.offset;
      manifestBytes = latest;
      loadedItemCount = fresh.items.length;
      if (items.length === 0 && loadedItemCount > 0) {
        throw new Error('Refusing to overwrite a non-empty media index with an empty one.');
      }
    }
    if (manifestBytes) {
      const key = backupKey();
      const existing = await storage.get(key);
      if (!existing) await storage.put(key, manifestBytes, 'text/plain', true);
    }
    const contents = JSON.stringify({ offset, items });
    const bytes = new TextEncoder().encode(contents);
    await storage.put(MANIFEST_KEY, bytes, 'text/plain', true);
    manifestBytes = bytes;
  }

  async function telegram(method, payload) {
    const response = await fetchImpl('https://api.telegram.org/bot' + botToken + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json; charset=utf-8' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify(payload)
    });
    let result;
    try {
      result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer()));
    } catch {
      throw new Error('Telegram returned an invalid response.');
    }
    if (!response.ok || !result.ok) throw new Error('Telegram API request failed for ' + method + '.');
    return result.result;
  }

  async function storeFile(item, data) {
    const objectKey = buildObjectKey(item.kind, item.id, item.fileName);
    await storage.put(objectKey, data, item.mimeType, false);
    const size = await storage.size(objectKey);
    if (size !== data.length) throw new Error('Supabase object verification failed.');
    item.objectKey = objectKey;
  }

  async function deleteStoredFile(item) {
    let objectKey = item.objectKey;
    if (!objectKey) {
      objectKey = buildObjectKey(item.kind, item.id, item.fileName);
      let stored = await storage.get(objectKey);
      if (!stored && (item.kind === 'document' || item.kind === 'image')) {
        const legacyKey = buildObjectKey('other', item.id, item.fileName);
        if (legacyKey !== objectKey) {
          stored = await storage.get(legacyKey);
          if (stored) objectKey = legacyKey;
        }
      }
    }
    if (objectKey) await storage.remove(objectKey);
  }

  async function sendReviewMessage(item, extra) {
    const message = 'ملف جديد للمراجعة قبل نشره في المنصة:\n' +
      'العنوان: ' + item.title + '\n' +
      'التصنيف: ' + CATEGORY_NAMES[item.category] + '\n' +
      'النوع: ' + item.fileName;
    await telegram('sendMessage', Object.assign({
      chat_id: mediaGroupId,
      text: message,
      reply_markup: {
        inline_keyboard: [[
          { text: 'اعتماد ونشر', callback_data: 'media:approve:' + item.id },
          { text: 'رفض', callback_data: 'media:reject:' + item.id }
        ]]
      }
    }, extra || {}));
  }

  async function receiveFile(message) {
    const attachment = getAttachment(message);
    if (!attachment) return;
    const topicCategory = topicMap ? topicMap[threadKey(message)] : undefined;
    if (topicMap && !topicCategory) return;
    if (items.filter((item) => item.status === 'approved' || item.status === 'pending').length >= MAX_LIBRARY_ITEMS) {
      await telegram('sendMessage', {
        chat_id: mediaGroupId,
        text: 'لم يُحفظ الملف؛ وصلت المكتبة إلى الحد المسموح. احذف بعض المواد أولًا.',
        ...threadExtra(message)
      });
      return;
    }
    if (attachment.file.file_size > MAX_FILE_BYTES) {
      await telegram('sendMessage', {
        chat_id: mediaGroupId,
        text: 'لم يُحفظ الملف؛ الحد الأقصى لحجم الملف هو 20 ميجابايت.',
        ...threadExtra(message)
      });
      return;
    }
    if (items.some((item) => item.status !== 'removed' && item.fileUniqueId === attachment.file.file_unique_id)) return;

    const fileInfo = await telegram('getFile', { file_id: attachment.file.file_id });
    if (!fileInfo.file_path || fileInfo.file_path.split('/').some((segment) =>
      !/^[A-Za-z0-9._-]+$/.test(segment) || segment === '.' || segment === '..')) {
      throw new Error('Telegram returned an invalid file path.');
    }
    const downloadUrl = 'https://api.telegram.org/file/bot' + botToken + '/' +
      fileInfo.file_path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
    const download = await fetchImpl(downloadUrl, { signal: AbortSignal.timeout(30000) });
    if (!download.ok) throw new Error('Telegram file download failed.');
    const data = new Uint8Array(await download.arrayBuffer());
    if (data.length === 0 || data.length > MAX_FILE_BYTES) throw new Error('Telegram file size is outside the allowed limit.');

    const id = crypto.randomUUID();
    const caption = typeof message.caption === 'string' ? message.caption : '';
    const item = {
      id,
      storedName: id + attachment.extension,
      fileName: attachment.fileName.split('/').pop().slice(0, 180),
      fileUniqueId: attachment.file.file_unique_id,
      mimeType: attachment.mimeType,
      kind: attachment.kind,
      category: categoryFromCaption(caption, topicCategory || attachment.defaultCategory),
      title: cleanTitle(caption, attachment.fileName),
      status: 'pending',
      uploadedAt: new Date((message.date || Date.now() / 1000) * 1000).toISOString()
    };
    item.objectKey = buildObjectKey(item.kind, item.id, item.fileName);
    await storeFile(item, data);
    items.push(item);
    try {
      await save();
    } catch (error) {
      items = items.filter((candidate) => candidate.id !== id);
      await deleteStoredFile(item);
      throw error;
    }
    try {
      await sendReviewMessage(item, threadExtra(message));
    } catch (error) {
      items = items.filter((candidate) => candidate.id !== id);
      await save();
      await deleteStoredFile(item);
      throw error;
    }
  }

  async function isGroupAdministrator(userId) {
    if (!userId) return false;
    const member = await telegram('getChatMember', { chat_id: mediaGroupId, user_id: userId });
    return Boolean(member && ['creator', 'administrator'].includes(member.status));
  }

  async function removeApprovedMedia(message) {
    const match = typeof message.text === 'string' &&
      message.text.match(/^\/media-remove(?:@\w+)?\s+([0-9a-f-]{36})\s*$/i);
    if (!match) return false;
    if (!await isGroupAdministrator(message.from && message.from.id)) {
      await telegram('sendMessage', { chat_id: mediaGroupId, text: 'حذف مواد المكتبة متاح لمشرفي المجموعة فقط.', ...threadExtra(message) });
      return true;
    }
    const item = items.find((candidate) => candidate.id === match[1] && candidate.status === 'approved');
    if (!item) {
      await telegram('sendMessage', { chat_id: mediaGroupId, text: 'المادة غير موجودة أو سبق حذفها.', ...threadExtra(message) });
      return true;
    }
    const previousStatus = item.status;
    item.status = 'removed';
    item.removedAt = new Date().toISOString();
    try {
      await save();
    } catch (error) {
      item.status = previousStatus;
      delete item.removedAt;
      throw error;
    }
    await deleteStoredFile(item);
    await telegram('sendMessage', { chat_id: mediaGroupId, text: 'حُذفت المادة من مكتبة المنصة: ' + item.title, ...threadExtra(message) });
    return true;
  }

  async function processCallback(callback) {
    const match = typeof callback.data === 'string' && callback.data.match(/^media:(approve|reject):([0-9a-f-]{36})$/i);
    if (!match || !callback.message || String(callback.message.chat.id) !== String(mediaGroupId)) {
      await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'الطلب غير صالح.' });
      return;
    }
    if (!await isGroupAdministrator(callback.from && callback.from.id)) {
      await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'اعتماد الملفات متاح لمشرفي المجموعة فقط.', show_alert: true });
      return;
    }
    const item = items.find((candidate) => candidate.id === match[2] && candidate.status === 'pending');
    if (!item) {
      await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'تمت معالجة الملف أو لم يعد موجودًا.' });
      return;
    }
    const approved = match[1] === 'approve';
    item.status = approved ? 'approved' : 'rejected';
    item.reviewedAt = new Date().toISOString();
    try {
      await save();
    } catch (error) {
      item.status = 'pending';
      delete item.reviewedAt;
      throw error;
    }
    if (!approved) await deleteStoredFile(item);
    try {
      await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: approved ? 'تم اعتماد الملف ونشره.' : 'تم رفض الملف.' });
      await telegram('editMessageText', {
        chat_id: mediaGroupId,
        message_id: callback.message.message_id,
        text: approved
          ? 'تم اعتماد ونشر الملف: ' + item.title + '\nللحذف لاحقًا استخدم /media-remove ' + item.id
          : 'تم رفض الملف: ' + item.title
      });
    } catch (error) {
      console.error('Telegram media review notification failed: ' + error.message);
    }
  }

  await load();
  try {
    const message = update && update.message;
    if (message && isQuestionReply(message, env)) {
      // رد مشرف على سؤال زائر: يتحفظ مسودة. الخطأ بيتسجل بس، عشان تيليجرام ما يعيدش التحديث ويكرر المسودة.
      try {
        await handleQuestionReply(message, env, telegram, fetchImpl, threadExtra(message));
      } catch (error) {
        console.error('Question reply failed: ' + (error && error.message ? error.message : 'unknown error'));
      }
      return;
    }
    if (message) {
      const chatId = message.chat && message.chat.id;
      if (chatId != null && String(chatId) === String(mediaGroupId)) {
        if (await removeApprovedMedia(message)) return;
        await receiveFile(message);
        return;
      }
    }
    if (update && update.callback_query) await processCallback(update.callback_query);
  } finally {
    // Like the polling loop: a failing update is skipped, and the stored offset moves past it so a
    // rollback to polling never replays updates the webhook already handled.
    if (update && Number.isSafeInteger(update.update_id)) {
      const next = update.update_id + 1;
      if (offset === null || next > offset) {
        offset = next;
        await save();
      }
    }
  }
}

function constantTimeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

/**
 * Durable Object that applies updates one at a time. The Worker holds no state of its own.
 */
export class MediaBotQueue {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.tail = Promise.resolve();
  }

  async fetch(request) {
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('bad request', { status: 400 });
    }
    const run = this.tail.then(async () => {
      try {
        await processMediaUpdate(update, this.env, globalThis.fetch.bind(globalThis));
      } catch (error) {
        console.error('Telegram media update ' + (update && update.update_id) + ' skipped: ' + error.message);
      }
    });
    this.tail = run;
    await run;
    return new Response('ok', { status: 200 });
  }
}

/**
 * Webhook entry. Returns null (request continues to Railway) unless the webhook secret, the bot
 * settings and the Durable Object binding are all present.
 */
export async function mediaWebhookRoute(request, env, ctx) {
  if (!env || env.DEPLOYMENT_ENV !== 'production') return null;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  if (pathname !== WEBHOOK_PATH) return null;
  const secret = cleanValue(env.TELEGRAM_WEBHOOK_SECRET);
  if (!secret || !env.MEDIA_BOT_QUEUE || !cleanValue(env.TELEGRAM_BOT_TOKEN) ||
      !cleanValue(env.TELEGRAM_MEDIA_GROUP_ID || env.TELEGRAM_CHAT_ID) ||
      !cleanValue(env.SUPABASE_URL) || !cleanValue(env.SUPABASE_SERVICE_ROLE_KEY)) return null;

  const json = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
  if (request.method !== 'POST') return json(405, { error: 'method' });
  const provided = request.headers.get('x-telegram-bot-api-secret-token') || '';
  if (!constantTimeEqual(provided, secret)) return json(403, { error: 'forbidden' });
  const text = await request.text();
  if (text.length > 1024 * 1024) return json(413, { error: 'too large' });
  let update;
  try {
    update = JSON.parse(text);
  } catch {
    return json(400, { error: 'bad request' });
  }
  if (!update || typeof update !== 'object' || !Number.isSafeInteger(update.update_id)) return json(400, { error: 'bad request' });

  const stub = env.MEDIA_BOT_QUEUE.get(env.MEDIA_BOT_QUEUE.idFromName('media'));
  const work = stub.fetch('https://media-bot.internal/update', { method: 'POST', body: JSON.stringify(update) });
  const guarded = work.catch((error) => console.error('Media bot queue failed: ' + error.message));
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(guarded);
  // Telegram waits for the answer: reply as soon as the update is applied, or after 20 s, whichever is first.
  let timer;
  await Promise.race([guarded, new Promise((resolve) => { timer = setTimeout(resolve, WEBHOOK_WAIT_MS); })]);
  clearTimeout(timer);
  return json(200, { ok: true });
}
