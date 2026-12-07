'use strict';

/**
 * Owner-only maintenance: rebuild `library/media-index.json` from the objects that already exist
 * in the storage bucket, without the Telegram bot.
 *
 * The library index is the only list the page reads, so when it is emptied (the 30-byte
 * `items: []` file the guard in #261 now prevents) the files are still in the bucket but the page
 * shows nothing. This route lists what is actually stored and writes an index that covers it.
 *
 * Safety rules, all enforced here and covered by tests:
 *   - It never deletes a stored object: the only storage writes are the manifest and its daily backup.
 *   - It never rewrites an entry that already exists: those items are carried over untouched.
 *   - A file that the newest non-empty backup already describes is restored with that entry
 *     (same id, title, status), so a reviewed file comes back as it was.
 *   - Anything else is added as `pending`, which the page does not show, unless the caller asks
 *     for `approved` explicitly. Publishing a file is the owner's decision, not a side effect.
 *   - A failed read of the manifest aborts before any write, and an empty result never overwrites
 *     a non-empty index.
 */

import { isValidManifest } from './public-api.js';
import { isOwner } from './admin-api.js';

const MANIFEST_KEY = 'library/media-index.json';
const BACKUP_PREFIX = 'library/media-index.backup-';
const LIBRARY_PREFIX = 'library/';
const MAX_OBJECTS = 2000;
const MAX_DEPTH = 4;

const ALLOWED_EXTENSIONS = new Set([
  '.aac', '.epub', '.flac', '.jpeg', '.jpg', '.m4a', '.m4v', '.mp3', '.mp4', '.oga',
  '.ogg', '.opus', '.pdf', '.png', '.txt', '.wav', '.webm', '.webp'
]);

const DIRECTORY_KINDS = {
  audio: { kind: 'audio', category: 'audio' },
  video: { kind: 'video', category: 'video' },
  books: { kind: 'document', category: 'books' },
  images: { kind: 'image', category: 'images' },
  other: { kind: 'other', category: 'other' }
};

const EXTENSION_TYPES = {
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

const NOT_OWNER = 'إعادة بناء فهرس المكتبة متاحة لصاحب الحساب فقط.';

function cleanValue(value) {
  return String(value == null ? '' : value).replace(/[\uFEFF\u200B\s]/g, '');
}

function jsonResponse(status, payload, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {})
    }
  });
}

/** Same bucket and keys as the media bot, resolved from the Worker's own secrets. */
export function createRebuildStorage(env, fetchImpl) {
  const base = cleanValue(env && env.SUPABASE_URL).replace(/\/+$/, '');
  const key = cleanValue(env && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!base || !key) return null;
  let origin;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
    origin = parsed.origin;
  } catch {
    return null;
  }
  const bucketRaw = cleanValue(env && env.SUPABASE_STORAGE_BUCKET) || 'haress-media';
  const bucket = /^[A-Za-z0-9._-]{1,80}$/.test(bucketRaw) ? bucketRaw : 'haress-media';
  const auth = { apikey: key, Authorization: 'Bearer ' + key };
  const objectUrl = (objectKey) => origin + '/storage/v1/object/' + bucket +
    '/' + encodeURIComponent(objectKey).replace(/%2F/g, '/');

  return {
    bucket,
    async get(objectKey) {
      const res = await fetchImpl(objectUrl(objectKey), { headers: auth });
      if (res.status === 404) return null;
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
    async list(prefix, limit, offset) {
      const res = await fetchImpl(origin + '/storage/v1/object/list/' + bucket, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit, offset, sortBy: { column: 'name', order: 'asc' } })
      });
      if (!res.ok) throw new Error('Supabase storage ' + res.status);
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('Supabase storage list returned an unexpected body.');
      return rows;
    }
  };
}

function isFolder(entry) {
  return !entry || entry.id == null || entry.metadata == null;
}

function safeName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 &&
    !value.includes('/') && !value.includes('\\') && value !== '.' && value !== '..';
}

/** Every object under `library/`, excluding the manifest and its backups. */
async function listLibraryObjects(storage) {
  const objects = [];
  const seen = new Set();
  async function walk(prefix, depth) {
    if (depth > MAX_DEPTH || objects.length >= MAX_OBJECTS) return;
    for (let offset = 0; offset < MAX_OBJECTS; offset += 100) {
      const rows = await storage.list(prefix, 100, offset);
      if (!rows.length) break;
      for (const entry of rows) {
        if (!entry || !safeName(entry.name)) continue;
        const path = prefix + entry.name;
        if (isFolder(entry)) {
          if (!seen.has(path + '/')) {
            seen.add(path + '/');
            await walk(path + '/', depth + 1);
          }
          continue;
        }
        if (path === MANIFEST_KEY || path.startsWith(BACKUP_PREFIX)) continue;
        objects.push({
          path,
          size: Number(entry.metadata && entry.metadata.size) || 0,
          mimeType: String((entry.metadata && entry.metadata.mimetype) || ''),
          updatedAt: String((entry.metadata && (entry.metadata.lastModified || entry.metadata.updated_at)) || '')
        });
        if (objects.length >= MAX_OBJECTS) return;
      }
      if (rows.length < 100) break;
    }
  }
  await walk(LIBRARY_PREFIX, 0);
  return objects;
}

/** The newest backup that still has items, used to restore entries exactly as they were. */
async function newestBackup(storage) {
  let names = [];
  try {
    const rows = await storage.list(LIBRARY_PREFIX, 100, 0);
    names = rows
      .filter((entry) => entry && typeof entry.name === 'string' && entry.name.startsWith('media-index.backup-'))
      .map((entry) => entry.name)
      .sort()
      .reverse();
  } catch {
    return null;
  }
  for (const name of names) {
    let bytes;
    try {
      bytes = await storage.get(LIBRARY_PREFIX + name);
    } catch {
      continue;
    }
    if (!bytes) continue;
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      continue;
    }
    if (!isValidManifest(parsed) || parsed.items.length === 0) continue;
    const byObjectKey = new Map();
    for (const item of parsed.items) {
      if (item && typeof item.objectKey === 'string' && !byObjectKey.has(item.objectKey)) {
        byObjectKey.set(item.objectKey, item);
      }
    }
    return { key: LIBRARY_PREFIX + name, items: parsed.items, byObjectKey };
  }
  return null;
}

function titleFromFileName(fileName) {
  const base = String(fileName || 'ملف').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return (base || 'ملف').slice(0, 160);
}

/**
 * A new entry for a stored object the index has never described.
 * Returns null for a file the library format cannot describe (an extension the index rejects),
 * so one stray file can never make the whole manifest invalid.
 */
function recoveredItem(object, status) {
  const segments = object.path.split('/');
  const directory = segments[1] || 'other';
  const itemId = segments[2] || '';
  const fileName = segments[segments.length - 1] || 'file';
  const byDirectory = DIRECTORY_KINDS[directory] || DIRECTORY_KINDS.other;
  const dot = fileName.lastIndexOf('.');
  const extension = dot > 0 ? fileName.slice(dot).toLowerCase() : '';
  if (!ALLOWED_EXTENSIONS.has(extension)) return null;
  const type = EXTENSION_TYPES[extension] || byDirectory;
  // The index only accepts an objectKey built from the item id, so a file stored under a folder
  // that is not an item id cannot be described: it is reported as skipped, never guessed at.
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(itemId) ? itemId : '';
  if (!id) return null;
  if (object.path !== 'library/' + directory + '/' + id + '/' + fileName) return null;
  const uploadedAt = Number.isFinite(Date.parse(object.updatedAt || ''))
    ? new Date(object.updatedAt).toISOString()
    : new Date().toISOString();
  return {
    id,
    storedName: id + extension,
    fileName,
    fileUniqueId: 'recovered:' + object.path,
    mimeType: object.mimeType || type.mimeType,
    kind: type.kind,
    category: type.category,
    title: titleFromFileName(fileName),
    status,
    uploadedAt,
    recoveredAt: new Date().toISOString(),
    objectKey: object.path
  };
}

/**
 * Computes the rebuilt index without writing anything. Exported so the plan can be tested and
 * inspected on its own.
 */
export function planRebuild(current, objects, backup, status) {
  const items = Array.isArray(current && current.items) ? current.items.slice() : [];
  const offset = current && current.offset !== undefined ? current.offset : null;
  const knownKeys = new Set();
  const knownUniqueIds = new Set();
  for (const item of items) {
    if (item && typeof item.objectKey === 'string') knownKeys.add(item.objectKey);
    if (item && typeof item.fileUniqueId === 'string') knownUniqueIds.add(item.fileUniqueId);
  }
  const storedPaths = new Set(objects.map((object) => object.path));
  const added = [];
  const restoredFromBackup = [];
  const skipped = [];
  for (const object of objects) {
    if (knownKeys.has(object.path)) continue;
    const fromBackup = backup && backup.byObjectKey.get(object.path);
    if (fromBackup) {
      if (fromBackup.fileUniqueId && knownUniqueIds.has(fromBackup.fileUniqueId)) continue;
      const restored = { ...fromBackup, objectKey: object.path };
      items.push(restored);
      added.push(restored);
      restoredFromBackup.push(object.path);
      knownKeys.add(object.path);
      if (restored.fileUniqueId) knownUniqueIds.add(restored.fileUniqueId);
      continue;
    }
    const recovered = recoveredItem(object, status);
    if (!recovered) {
      skipped.push(object.path);
      continue;
    }
    items.push(recovered);
    added.push(recovered);
    knownKeys.add(object.path);
  }
  const missingObjects = [];
  for (const item of items) {
    if (item && typeof item.objectKey === 'string' && !storedPaths.has(item.objectKey)) {
      missingObjects.push(item.objectKey);
    }
  }
  return {
    offset,
    items,
    added,
    restoredFromBackup,
    skipped,
    missingObjects,
    before: Array.isArray(current && current.items) ? current.items.length : 0
  };
}

/**
 * POST /api/admin/library/rebuild — owner only.
 * `?status=approved` publishes files the index has never described; the default is `pending`.
 * `?dryRun=1` returns the plan and writes nothing.
 */
export async function libraryRebuildRoute(request, access, env, fetchImpl) {
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'استخدم POST.' }, { Allow: 'POST, OPTIONS' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(401, { error: 'يلزم تسجيل الدخول بحساب مشرف.' });
  if (!isOwner(admin, env)) return jsonResponse(403, { error: NOT_OWNER });

  const storage = createRebuildStorage(env, fetchImpl);
  if (!storage) return jsonResponse(503, { error: 'تخزين المكتبة غير مهيأ على هذا النشر.' });

  const url = new URL(request.url);
  const status = url.searchParams.get('status') === 'approved' ? 'approved' : 'pending';
  const dryRun = ['1', 'true', 'yes'].includes(String(url.searchParams.get('dryRun') || '').toLowerCase());

  // A failed read must abort: writing after a failed read is exactly how an index gets lost.
  let currentBytes = null;
  let current = null;
  try {
    currentBytes = await storage.get(MANIFEST_KEY);
  } catch {
    return jsonResponse(502, { error: 'تعذر قراءة فهرس المكتبة؛ لم يُكتب شيء.' });
  }
  if (currentBytes) {
    try {
      current = JSON.parse(new TextDecoder().decode(currentBytes));
    } catch {
      return jsonResponse(502, { error: 'فهرس المكتبة غير صالح؛ لم يُكتب شيء.' });
    }
    if (!isValidManifest(current)) {
      return jsonResponse(502, { error: 'فهرس المكتبة غير صالح؛ لم يُكتب شيء.' });
    }
  }

  let objects;
  try {
    objects = await listLibraryObjects(storage);
  } catch {
    return jsonResponse(502, { error: 'تعذر قراءة محتويات التخزين؛ لم يُكتب شيء.' });
  }

  const backup = await newestBackup(storage);
  const plan = planRebuild(current, objects, backup, status);

  if (plan.items.length === 0 && plan.before > 0) {
    return jsonResponse(409, { error: 'النتيجة فهرس فارغ فوق فهرس فيه عناصر؛ لم يُكتب شيء.' });
  }

  const report = {
    ok: true,
    dryRun,
    wrote: false,
    bucket: storage.bucket,
    manifestKey: MANIFEST_KEY,
    status,
    before: plan.before,
    after: plan.items.length,
    storedObjects: objects.length,
    added: plan.added.length,
    restoredFromBackup: plan.restoredFromBackup.length,
    recovered: plan.added.length - plan.restoredFromBackup.length,
    skipped: plan.skipped.length,
    skippedSample: plan.skipped.slice(0, 10),
    missingObjects: plan.missingObjects.length,
    missingSample: plan.missingObjects.slice(0, 10),
    backupSource: backup ? backup.key : null,
    addedSample: plan.added.slice(0, 10).map((item) => ({
      objectKey: item.objectKey,
      title: item.title,
      status: item.status,
      restored: Boolean(backup && backup.byObjectKey.get(item.objectKey))
    }))
  };

  if (dryRun) return jsonResponse(200, report);
  if (plan.added.length === 0 && current) {
    // Nothing to add: leave the stored bytes exactly as they are.
    return jsonResponse(200, { ...report, wrote: false, unchanged: true });
  }

  const backupKey = BACKUP_PREFIX + new Date().toISOString().slice(0, 10) + '.json';
  try {
    if (currentBytes) {
      const existing = await storage.get(backupKey).catch(() => null);
      if (!existing) await storage.put(backupKey, currentBytes, 'text/plain', true);
    }
    const contents = JSON.stringify({ offset: plan.offset, items: plan.items });
    await storage.put(MANIFEST_KEY, new TextEncoder().encode(contents), 'text/plain', true);
  } catch {
    return jsonResponse(502, { error: 'تعذر كتابة فهرس المكتبة.' });
  }

  return jsonResponse(200, { ...report, wrote: true, backupKey });
}
