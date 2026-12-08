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
 *   - The plan is validated with the same `isValidManifest` the public API uses before anything is
 *     written: one item the format rejects would take `/api/library` down (503) and leave the index
 *     unable to repair itself, so an invalid plan is refused and the offending items are named.
 *     A file whose extension disagrees with the folder it sits in is skipped with a reason instead.
 *   - A truncated bucket listing never writes: a partial index that claims to be complete is worse
 *     than no index.
 */

import { isValidManifest } from './public-api.js';
import { isOwner, ownerConfigured } from './admin-api.js';

const MANIFEST_KEY = 'library/media-index.json';
const BACKUP_PREFIX = 'library/media-index.backup-';
const LIBRARY_PREFIX = 'library/';
const MAX_OBJECTS = 2000;
const MAX_DEPTH = 4;
const LIST_PAGE_SIZE = 100;
const MAX_PAGES_PER_PREFIX = 20;

const ALLOWED_EXTENSIONS = new Set([
  '.aac', '.epub', '.flac', '.jpeg', '.jpg', '.m4a', '.m4v', '.mp3', '.mp4', '.oga',
  '.ogg', '.opus', '.pdf', '.png', '.txt', '.wav', '.webm', '.webp'
]);

const DIRECTORY_KINDS = {
  audio: { kind: 'audio', category: 'audio' },
  video: { kind: 'video', category: 'video' },
  books: { kind: 'document', category: 'books' },
  images: { kind: 'image', category: 'images' },
  // `library/other` holds documents and images (the only kinds the index accepts there), so the
  // kind comes from the extension rather than from the folder.
  other: { kind: null, category: null }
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
const OWNER_NOT_CONFIGURED = 'لم يُضبط مالك الموقع على العامل (OWNER_ADMIN_IDS أو OWNER_ADMIN_EMAILS)، فلا يمكن التحقق من صاحب الحساب الآن.';

function cleanValue(value) {
  return String(value == null ? '' : value).replace(/[\uFEFF\u200B\s]/g, '');
}

function sameBytes(left, right) {
  const a = left == null ? null : left;
  const b = right == null ? null : right;
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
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
    !value.includes('/') && !value.includes('\\') && value !== '.' && value !== '..' &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

/**
 * Every object under `library/`, excluding the manifest and its backups.
 * `truncated` is set when the walk stopped at the object cap or the depth cap: the caller must not
 * write a plan built from an incomplete listing.
 */
export async function listLibraryObjects(storage) {
  const objects = [];
  const seen = new Set();
  let truncated = false;
  async function walk(prefix, depth) {
    if (depth > MAX_DEPTH) {
      truncated = true;
      return;
    }
    // Pages are counted, not offsets: a prefix can return full pages of entries that do not become
    // objects (folders, the manifest, backups), so stopping on `offset < MAX_OBJECTS` could end the
    // walk on a full page without ever noticing there were more entries. Running out of pages while
    // the last page was full is truncation.
    for (let page = 0; page < MAX_PAGES_PER_PREFIX; page += 1) {
      if (objects.length >= MAX_OBJECTS) {
        truncated = true;
        return;
      }
      const rows = await storage.list(prefix, LIST_PAGE_SIZE, page * LIST_PAGE_SIZE);
      if (!rows.length) return;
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
        if (objects.length >= MAX_OBJECTS) {
          truncated = true;
          return;
        }
      }
      if (rows.length < LIST_PAGE_SIZE) return;
    }
    // Every allowed page came back full: there may be more entries under this prefix.
    truncated = true;
  }
  await walk(LIBRARY_PREFIX, 0);
  return { objects, truncated };
}

const MAX_LISTING_PAGES = 50;

/**
 * The newest backup that still has items, used to restore entries exactly as they were.
 * The top level of `library/` also holds the folders and the manifest, so the backups are read
 * across every page: stopping after the first 100 entries would silently restore from an older
 * snapshot once enough backups accumulate.
 */
async function newestBackup(storage) {
  let names = [];
  let scanComplete = true;
  for (let page = 0; page < MAX_LISTING_PAGES; page += 1) {
    let rows;
    try {
      rows = await storage.list(LIBRARY_PREFIX, 100, page * 100);
    } catch {
      scanComplete = false;
      break;
    }
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const entry of rows) {
      if (entry && typeof entry.name === 'string' && entry.name.startsWith('media-index.backup-')) {
        names.push(entry.name);
      }
    }
    if (rows.length < 100) break;
    if (page === MAX_LISTING_PAGES - 1) scanComplete = false;
  }
  names.sort().reverse();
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
    return { key: LIBRARY_PREFIX + name, items: parsed.items, byObjectKey, scanComplete };
  }
  return { key: null, items: [], byObjectKey: new Map(), scanComplete };
}

function titleFromFileName(fileName) {
  const base = String(fileName || 'ملف').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return (base || 'ملف').slice(0, 160);
}

const ITEM_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The item id a stored object's folder carries, or '' when the folder is not an item id. */
function itemIdFromPath(path) {
  const segments = String(path || '').split('/');
  const candidate = segments[2] || '';
  return ITEM_ID_PATTERN.test(candidate) ? candidate.toLowerCase() : '';
}

/**
 * A new entry for a stored object the index has never described, or `{ skip: reason }` for a file
 * the index format cannot describe.
 *
 * The public API derives an item's folder from its kind (`buildObjectKey`), so the kind must agree
 * with the folder the file actually sits in: a PDF under `library/audio` described as a document
 * would make the whole manifest invalid, and an invalid manifest takes `/api/library` down. Such a
 * file is skipped with a reason and reported, never guessed at.
 */
function recoveredItem(object, status) {
  const segments = object.path.split('/');
  const directory = segments[1] || '';
  const itemId = segments[2] || '';
  const fileName = segments[segments.length - 1] || 'file';
  const byDirectory = DIRECTORY_KINDS[directory];
  if (!byDirectory) return { skip: 'unexpected-folder' };
  const dot = fileName.lastIndexOf('.');
  const extension = dot > 0 ? fileName.slice(dot).toLowerCase() : '';
  const byExtension = EXTENSION_TYPES[extension];
  if (!byExtension || !ALLOWED_EXTENSIONS.has(extension)) return { skip: 'unsupported-extension' };
  const fromOther = directory === 'other';
  const kind = fromOther ? byExtension.kind : byDirectory.kind;
  const category = fromOther ? byExtension.category : byDirectory.category;
  if (fromOther) {
    if (kind !== 'document' && kind !== 'image') return { skip: 'kind-not-allowed-in-other' };
  } else if (byExtension.kind !== byDirectory.kind) {
    return { skip: 'extension-does-not-match-folder' };
  }
  // The index only accepts an objectKey built from the item id, so a file stored under a folder
  // that is not an item id cannot be described: it is reported as skipped, never guessed at.
  const id = ITEM_ID_PATTERN.test(itemId) ? itemId : '';
  if (!id) return { skip: 'folder-is-not-an-item-id' };
  if (object.path !== 'library/' + directory + '/' + id + '/' + fileName) return { skip: 'unexpected-path' };
  const uploadedAt = Number.isFinite(Date.parse(object.updatedAt || ''))
    ? new Date(object.updatedAt).toISOString()
    : new Date().toISOString();
  const storedMime = String(object.mimeType || '');
  return {
    item: {
      id,
      storedName: id + extension,
      fileName,
      fileUniqueId: 'recovered:' + object.path,
      mimeType: storedMime && storedMime !== 'application/octet-stream' ? storedMime : byExtension.mimeType,
      kind,
      category,
      title: titleFromFileName(fileName),
      status,
      uploadedAt,
      recoveredAt: new Date().toISOString(),
      objectKey: object.path
    }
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
  // An entry can be stored without an objectKey (the manifest format allows it), and then nothing
  // in it points at the object's path. Matching on the id the object's folder carries is what keeps
  // one file from becoming a second entry with the same id.
  const knownIds = new Set();
  for (const item of items) {
    if (item && typeof item.objectKey === 'string') knownKeys.add(item.objectKey);
    if (item && typeof item.fileUniqueId === 'string') knownUniqueIds.add(item.fileUniqueId);
    if (item && typeof item.id === 'string' && item.id) knownIds.add(item.id.toLowerCase());
  }
  const storedPaths = new Set(objects.map((object) => object.path));
  const added = [];
  const restoredFromBackup = [];
  const skipped = [];
  for (const object of objects) {
    if (knownKeys.has(object.path)) continue;
    const objectId = itemIdFromPath(object.path);
    if (objectId && knownIds.has(objectId)) {
      // Already described, just without an objectKey: one id, one entry.
      skipped.push({ objectKey: object.path, reason: 'id-already-in-index' });
      continue;
    }
    const fromBackup = backup && backup.byObjectKey.get(object.path);
    if (fromBackup) {
      if (fromBackup.fileUniqueId && knownUniqueIds.has(fromBackup.fileUniqueId)) continue;
      if (fromBackup.id && knownIds.has(String(fromBackup.id).toLowerCase())) continue;
      const restored = { ...fromBackup, objectKey: object.path };
      items.push(restored);
      added.push(restored);
      restoredFromBackup.push(object.path);
      knownKeys.add(object.path);
      knownIds.add(String(restored.id).toLowerCase());
      if (restored.fileUniqueId) knownUniqueIds.add(restored.fileUniqueId);
      continue;
    }
    const recovered = recoveredItem(object, status);
    if (!recovered.item) {
      skipped.push({ objectKey: object.path, reason: recovered.skip });
      continue;
    }
    items.push(recovered.item);
    added.push(recovered.item);
    knownKeys.add(object.path);
    knownIds.add(recovered.item.id.toLowerCase());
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
 * The items of a candidate manifest that `isValidManifest` would reject, named so the report can
 * say which file is the problem. One bad item makes the whole manifest invalid, so this is the
 * check that has to run before any write.
 */
export function invalidPlanItems(manifest) {
  const items = Array.isArray(manifest && manifest.items) ? manifest.items : [];
  const problems = [];
  items.forEach(function (item, index) {
    if (isValidManifest({ offset: null, items: [item] })) return;
    problems.push({
      index,
      id: item && typeof item.id === 'string' ? item.id : null,
      objectKey: item && typeof item.objectKey === 'string' ? item.objectKey : null,
      kind: item && typeof item.kind === 'string' ? item.kind : null
    });
  });
  return problems;
}

/**
 * Ids that appear more than once in an item list. The manifest format does not reject duplicates,
 * so the route compares the count before and after and refuses to introduce a new one.
 */
export function duplicateIds(items) {
  const seen = new Set();
  const repeated = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const id = item && typeof item.id === 'string' ? item.id.toLowerCase() : '';
    if (!id) continue;
    if (seen.has(id)) repeated.add(id);
    else seen.add(id);
  }
  return Array.from(repeated);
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
  if (!ownerConfigured(env)) {
    return jsonResponse(503, { error: OWNER_NOT_CONFIGURED, ownerConfigured: false });
  }
  if (!isOwner(admin, env)) return jsonResponse(403, { error: NOT_OWNER, ownerConfigured: true });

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

  let listing;
  try {
    listing = await listLibraryObjects(storage);
  } catch {
    return jsonResponse(502, { error: 'تعذر قراءة محتويات التخزين؛ لم يُكتب شيء.' });
  }
  const objects = listing.objects;
  const truncated = listing.truncated === true;

  const backup = await newestBackup(storage);
  const plan = planRebuild(current, objects, backup, status);
  const candidate = { offset: plan.offset, items: plan.items };
  const invalidItems = invalidPlanItems(candidate);
  const currentDuplicateIds = duplicateIds(current && current.items);
  const candidateDuplicateIds = duplicateIds(plan.items);
  const introducedDuplicates = candidateDuplicateIds.filter((id) => !currentDuplicateIds.includes(id));
  const planValid = invalidItems.length === 0 && isValidManifest(candidate) && introducedDuplicates.length === 0;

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
    truncated,
    planValid,
    invalidItems: invalidItems.length,
    invalidSample: invalidItems.slice(0, 10),
    duplicateIds: candidateDuplicateIds.length,
    introducedDuplicates: introducedDuplicates.slice(0, 10),
    missingObjects: plan.missingObjects.length,
    missingSample: plan.missingObjects.slice(0, 10),
    backupSource: backup && backup.key ? backup.key : null,
    backupScanComplete: backup ? backup.scanComplete !== false : true,
    addedSample: plan.added.slice(0, 10).map((item) => ({
      objectKey: item.objectKey,
      title: item.title,
      status: item.status,
      restored: Boolean(backup && backup.byObjectKey.get(item.objectKey))
    }))
  };

  if (dryRun) return jsonResponse(200, report);

  // One item the format rejects would make `/api/library` answer 503 and leave the index unable to
  // repair itself (every later run reads an invalid manifest and refuses). Never write one.
  if (!planValid) {
    // 422: the request was understood, but the plan it produced cannot be stored. It is not a
    // server fault (500) and not a conflict with another writer (409, used below).
    return jsonResponse(422, {
      ...report,
      ok: false,
      wrote: false,
      error: introducedDuplicates.length
        ? 'الخطة الناتجة تحتوي معرّفًا مكررًا؛ لم يُكتب شيء.'
        : 'الخطة الناتجة لا تطابق صيغة الفهرس؛ لم يُكتب شيء.',
      invalidSample: invalidItems.slice(0, 20)
    });
  }
  // A partial index that looks complete is worse than no index: refuse rather than guess.
  if (truncated) {
    return jsonResponse(409, {
      ...report,
      ok: false,
      wrote: false,
      error: 'قائمة التخزين غير مكتملة (تجاوزت حد الفحص)؛ لم يُكتب شيء.'
    });
  }

  if (plan.added.length === 0 && current) {
    // Nothing to add: leave the stored bytes exactly as they are.
    return jsonResponse(200, { ...report, wrote: false, unchanged: true });
  }

  // Storage offers no conditional write, so nothing stops a save that landed while this scan ran
  // from being overwritten by the copy built from the older read. Re-read the manifest and compare
  // bytes immediately before writing: on any change, write nothing and let the caller run it again.
  let latestBytes;
  try {
    latestBytes = await storage.get(MANIFEST_KEY);
  } catch {
    return jsonResponse(502, { ...report, ok: false, wrote: false, error: 'تعذر إعادة قراءة فهرس المكتبة قبل الكتابة؛ لم يُكتب شيء.' });
  }
  if (!sameBytes(latestBytes, currentBytes)) {
    return jsonResponse(409, {
      ...report,
      ok: false,
      wrote: false,
      error: 'تغيّر فهرس المكتبة أثناء إعادة البناء؛ لم يُكتب شيء. أعد المحاولة.'
    });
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
