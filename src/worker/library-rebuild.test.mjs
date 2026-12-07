import test from 'node:test';
import assert from 'node:assert/strict';

import { adminApiRoute } from './admin-api.js';
import { planRebuild, createRebuildStorage, libraryRebuildRoute } from './library-rebuild.js';

const BUCKET = 'haress-media';
const MANIFEST = 'library/media-index.json';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

const ENV = {
  DEPLOYMENT_ENV: 'production',
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_PUBLISHABLE_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  SUPABASE_STORAGE_BUCKET: BUCKET,
  OWNER_ADMIN_IDS: OWNER_ID,
  OWNER_ADMIN_EMAILS: ''
};


/** A manifest item that satisfies isValidManifest (storedName = id + extension, unique id, etc.). */
function makeItem({ id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', fileName = 'old.png', title = 'قديم', status = 'approved', objectKey } = {}) {
  const extension = '.' + fileName.split('.').pop();
  const kind = ['.mp3', '.m4a', '.wav'].includes(extension) ? 'audio' : ['.mp4', '.webm'].includes(extension) ? 'video' : 'image';
  const category = kind === 'audio' ? 'audio' : kind === 'video' ? 'video' : 'images';
  const mimeType = kind === 'audio' ? 'audio/mpeg' : kind === 'video' ? 'video/mp4' : 'image/png';
  const directory = kind === 'audio' ? 'audio' : kind === 'video' ? 'video' : 'images';
  return {
    id,
    storedName: id + extension,
    fileName,
    fileUniqueId: 'unique-' + id,
    mimeType,
    kind,
    category,
    title,
    status,
    uploadedAt: '2026-12-01T00:00:00.000Z',
    objectKey: objectKey || 'library/' + directory + '/' + id + '/' + fileName
  };
}

function folder(name) {
  return { name, id: null, metadata: null };
}

function file(name, size = 10, mimetype = 'application/octet-stream') {
  return { name, id: 'obj-' + name, metadata: { size, mimetype } };
}

/**
 * A fake Supabase: storage objects, the auth endpoint, admin_users, and a request log so a test
 * can assert that nothing was deleted and which paths were written.
 */
function fakeSupabase({ objects = {}, listing = {}, users = {} } = {}) {
  const calls = [];
  const writes = [];
  const deletes = [];
  const store = new Map(Object.entries(objects));
  async function fetchImpl(url, init = {}) {
    const parsed = new URL(url);
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ method, path: parsed.pathname, url });
    if (method === 'DELETE') {
      deletes.push(parsed.pathname);
      return new Response(null, { status: 200 });
    }
    if (parsed.pathname === '/auth/v1/user') {
      const header = (init.headers && (init.headers.Authorization || init.headers.authorization)) || '';
      const user = users[header.replace(/^Bearer\s+/i, '')];
      return user ? Response.json(user) : new Response('{}', { status: 401 });
    }
    if (parsed.pathname.startsWith('/rest/v1/admin_users')) {
      const id = decodeURIComponent(parsed.searchParams.get('user_id') || '').replace(/^eq\./, '');
      return Response.json(id === OWNER_ID || id === ADMIN_ID ? [{ user_id: id }] : []);
    }
    if (parsed.pathname === '/storage/v1/object/list/' + BUCKET) {
      const body = JSON.parse(init.body || '{}');
      return Response.json(listing[body.prefix] || []);
    }
    if (parsed.pathname.startsWith('/storage/v1/object/' + BUCKET + '/')) {
      const key = decodeURIComponent(parsed.pathname.slice(('/storage/v1/object/' + BUCKET + '/').length));
      if (method === 'POST') {
        writes.push(key);
        store.set(key, init.body);
        return new Response('{}', { status: 200 });
      }
      const value = store.get(key);
      if (value === undefined) return new Response('not found', { status: 404 });
      return new Response(value, { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }
  return { fetchImpl, calls, writes, deletes, store };
}

function post(url, token = 'owner-token') {
  return new Request(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
}

function ownerUsers() {
  return {
    'owner-token': { id: OWNER_ID, email: 'owner@example.test' },
    'admin-token': { id: ADMIN_ID, email: 'admin@example.test' },
    'stranger-token': { id: '33333333-3333-4333-8333-333333333333', email: 'x@example.test' }
  };
}

function listingFor(paths) {
  // Turns object paths into the folder/file rows Supabase returns per prefix.
  const listing = {};
  const add = (prefix, row) => {
    listing[prefix] = listing[prefix] || [];
    if (!listing[prefix].some((entry) => entry.name === row.name)) listing[prefix].push(row);
  };
  for (const path of paths) {
    const segments = path.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      const prefix = segments.slice(0, depth).join('/') + '/';
      const name = segments[depth];
      const isLast = depth === segments.length - 1;
      add(prefix, isLast ? file(name) : folder(name));
    }
  }
  return listing;
}

test('plan keeps existing entries untouched and adds only the objects the index never described', () => {
  const existing = makeItem({ objectKey: 'library/images/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/old.png' });
  const current = { offset: null, items: [existing] };
  const objects = [
    { path: existing.objectKey, size: 5, mimeType: 'image/png' },
    { path: 'library/images/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/new.png', size: 9, mimeType: 'image/png' }
  ];
  const plan = planRebuild(current, objects, null, 'pending');
  assert.equal(plan.before, 1);
  assert.equal(plan.items.length, 2);
  assert.deepEqual(plan.items[0], existing);
  assert.equal(plan.added.length, 1);
  assert.equal(plan.added[0].status, 'pending');
  assert.equal(plan.added[0].objectKey, objects[1].path);
  assert.equal(plan.added[0].kind, 'image');
  assert.equal(plan.missingObjects.length, 0);
});

test('plan restores an entry from the newest backup with its own id, title and status', () => {
  const objectKey = 'library/images/cccccccc-cccc-4ccc-8ccc-cccccccccccc/shot.png';
  const backupItem = makeItem({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', fileName: 'shot.png', title: 'لقطة معتمدة', status: 'approved', objectKey });
  const backup = { key: 'library/media-index.backup-2026-12-07.json', items: [backupItem], byObjectKey: new Map([[objectKey, backupItem]]) };
  const plan = planRebuild({ offset: null, items: [] }, [{ path: objectKey, size: 1, mimeType: 'image/png' }], backup, 'pending');
  assert.equal(plan.added.length, 1);
  assert.equal(plan.items[0].status, 'approved');
  assert.equal(plan.items[0].title, 'لقطة معتمدة');
  assert.equal(plan.restoredFromBackup.length, 1);
});

test('plan never removes an entry whose object is missing from storage', () => {
  const current = { offset: null, items: [makeItem({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', fileName: 'a.mp3', title: 'بعيد' })] };
  const plan = planRebuild(current, [], null, 'pending');
  assert.equal(plan.items.length, 1);
  assert.deepEqual(plan.missingObjects, ['library/audio/dddddddd-dddd-4ddd-8ddd-dddddddddddd/a.mp3']);
});

test('owner rebuild writes the manifest, backs it up first, and deletes nothing', async () => {
  const objectKey = 'library/images/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/old.png';
  const current = { offset: null, items: [makeItem({ objectKey })] };
  const newPath = 'library/images/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/new.png';
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify(current) },
    listing: listingFor([objectKey, newPath]),
    users: ownerUsers()
  });
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, fake.fetchImpl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.wrote, true);
  assert.equal(body.before, 1);
  assert.equal(body.after, 2);
  assert.equal(body.recovered, 1);
  assert.equal(body.restoredFromBackup, 0);
  assert.deepEqual(fake.deletes, []);
  const written = JSON.parse(new TextDecoder().decode(fake.store.get(MANIFEST)));
  assert.equal(written.items.length, 2);
  assert.deepEqual(written.items[0], current.items[0]);
  assert.ok(fake.writes.some((key) => key.startsWith('library/media-index.backup-')));
  assert.equal(fake.writes.filter((key) => key === MANIFEST).length, 1);
});

test('a second run adds nothing and leaves the stored manifest byte for byte', async () => {
  const objectKey = 'library/images/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/old.png';
  const current = { offset: null, items: [makeItem({ objectKey })] };
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify(current) },
    listing: listingFor([objectKey, 'library/images/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/new.png']),
    users: ownerUsers()
  });
  const first = await (await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, fake.fetchImpl)).json();
  const writesAfterFirst = fake.writes.length;
  const second = await (await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, fake.fetchImpl)).json();
  assert.equal(first.wrote, true);
  assert.equal(second.wrote, false);
  assert.equal(second.added, 0);
  assert.equal(fake.writes.length, writesAfterFirst);
});

test('dry run reports the plan and writes nothing at all', async () => {
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify({ offset: null, items: [] }) },
    listing: listingFor(['library/audio/dddddddd-dddd-4ddd-8ddd-dddddddddddd/a.mp3']),
    users: ownerUsers()
  });
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild?dryRun=1'), ENV, fake.fetchImpl);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.dryRun, true);
  assert.equal(body.wrote, false);
  assert.equal(body.added, 1);
  assert.equal(body.status, 'pending');
  assert.deepEqual(fake.writes, []);
});

test('status=approved publishes recovered files; the default keeps them off the page', async () => {
  const objects = { [MANIFEST]: JSON.stringify({ offset: null, items: [] }) };
  const listing = listingFor(['library/video/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/clip.mp4']);
  const pendingFake = fakeSupabase({ objects: { ...objects }, listing, users: ownerUsers() });
  const pending = await (await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, pendingFake.fetchImpl)).json();
  assert.equal(pending.status, 'pending');
  const pendingWritten = JSON.parse(new TextDecoder().decode(pendingFake.store.get(MANIFEST)));
  assert.equal(pendingWritten.items[0].status, 'pending');

  const approvedFake = fakeSupabase({ objects: { ...objects }, listing, users: ownerUsers() });
  const approved = await (await adminApiRoute(post('https://site.test/api/admin/library/rebuild?status=approved'), ENV, approvedFake.fetchImpl)).json();
  assert.equal(approved.status, 'approved');
  const written = JSON.parse(new TextDecoder().decode(approvedFake.store.get(MANIFEST)));
  assert.equal(written.items[0].status, 'approved');
  assert.equal(written.items[0].kind, 'video');
});

test('a non-owner supervisor is refused and nothing is written', async () => {
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify({ offset: null, items: [] }) },
    listing: listingFor(['library/audio/ffffffff-ffff-4fff-8fff-ffffffffffff/a.mp3']),
    users: ownerUsers()
  });
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild', 'admin-token'), ENV, fake.fetchImpl);
  assert.equal(response.status, 403);
  assert.deepEqual(fake.writes, []);
});

test('an anonymous caller is refused', async () => {
  const fake = fakeSupabase({ objects: {}, listing: {}, users: ownerUsers() });
  const response = await adminApiRoute(new Request('https://site.test/api/admin/library/rebuild', { method: 'POST' }), ENV, fake.fetchImpl);
  assert.equal(response.status, 401);
  assert.deepEqual(fake.writes, []);
});

test('a failed manifest read aborts before any write', async () => {
  const fake = fakeSupabase({ objects: {}, listing: listingFor(['library/audio/ffffffff-ffff-4fff-8fff-ffffffffffff/a.mp3']), users: ownerUsers() });
  // Manifest reads succeed with 404 (missing) in the fake; force a hard failure instead.
  const failingFetch = async (url, init) => {
    if (String(url).includes(MANIFEST)) return new Response('boom', { status: 500 });
    return fake.fetchImpl(url, init);
  };
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, failingFetch);
  assert.equal(response.status, 502);
  assert.deepEqual(fake.writes, []);
});

test('an invalid manifest is refused rather than replaced', async () => {
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify({ nope: true }) },
    listing: listingFor(['library/audio/ffffffff-ffff-4fff-8fff-ffffffffffff/a.mp3']),
    users: ownerUsers()
  });
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, fake.fetchImpl);
  assert.equal(response.status, 502);
  assert.deepEqual(fake.writes, []);
});

test('an empty result never overwrites a non-empty index', async () => {
  const current = { offset: null, items: [makeItem({ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', fileName: 'a.mp3', title: 'بعيد' })] };
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify(current) },
    listing: {},
    users: ownerUsers()
  });
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild'), ENV, fake.fetchImpl);
  const body = await response.json();
  assert.equal(response.status, 200);
  // The missing entry is kept, so the result is not empty and nothing is lost.
  assert.equal(body.after, 1);
  assert.equal(body.missingObjects, 1);
  assert.deepEqual(fake.deletes, []);
});

test('the manifest and its backups are never listed as library objects', async () => {
  const fake = fakeSupabase({
    objects: { [MANIFEST]: JSON.stringify({ offset: null, items: [] }) },
    listing: listingFor(['library/media-index.json', 'library/media-index.backup-2026-12-07.json', 'library/audio/ffffffff-ffff-4fff-8fff-ffffffffffff/a.mp3']),
    users: ownerUsers()
  });
  const response = await adminApiRoute(post('https://site.test/api/admin/library/rebuild?dryRun=1'), ENV, fake.fetchImpl);
  const body = await response.json();
  assert.equal(body.added, 1);
  assert.equal(body.addedSample[0].objectKey, 'library/audio/ffffffff-ffff-4fff-8fff-ffffffffffff/a.mp3');
});

test('the storage client refuses to build without the Worker secrets', () => {
  assert.equal(createRebuildStorage({ SUPABASE_URL: 'https://x.supabase.co' }, () => {}), null);
  assert.equal(createRebuildStorage({ SUPABASE_SERVICE_ROLE_KEY: 'k' }, () => {}), null);
  assert.equal(createRebuildStorage({ SUPABASE_URL: 'http://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' }, () => {}), null);
});

test('a GET is not the rebuild verb', async () => {
  const fake = fakeSupabase({ objects: {}, listing: {}, users: ownerUsers() });
  const response = await libraryRebuildRoute(new Request('https://site.test/api/admin/library/rebuild'), {
    authenticateAdmin: async () => ({ id: OWNER_ID })
  }, ENV, fake.fetchImpl);
  assert.equal(response.status, 405);
});
