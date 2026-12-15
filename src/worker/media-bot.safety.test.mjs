// حماية فهرس المكتبة من التصفير: قراءة فاشلة مش «فهرس فاضي»،
// ومفيش كتابة فوق فهرس فيه عناصر بفهرس فاضي، ونسخة احتياطية يومية قبل أي كتابة.
import test from 'node:test';
import assert from 'node:assert/strict';
import { processMediaUpdate } from './media-bot.js';

const GROUP = '-1002660217755';
const MANIFEST = 'library/media-index.json';
const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const env = {
  DEPLOYMENT_ENV: 'production',
  TELEGRAM_BOT_TOKEN: '111:bot',
  TELEGRAM_MEDIA_GROUP_ID: GROUP,
  TELEGRAM_MEDIA_ENABLED: 'true',
  SUPABASE_URL: SUPABASE,
  SUPABASE_SERVICE_ROLE_KEY: 'service-key'
};

const today = () => new Date().toISOString().slice(0, 10);
const backupKey = () => 'library/media-index.backup-' + today() + '.json';

const item = (id) => ({
  id,
  storedName: id + '.mp3',
  fileName: 'a.mp3',
  fileUniqueId: 'u-' + id,
  mimeType: 'audio/mpeg',
  kind: 'audio',
  category: 'audio',
  title: 'مجلس',
  status: 'approved',
  uploadedAt: '2026-12-06T00:24:00.000Z'
});

// رسالة نصية في المجموعة: مفيش ملف ولا نداء تليجرام، فالمسار كله هو قراءة المانيفست وكتابته.
const textUpdate = (updateId) => ({ update_id: updateId, message: { date: 1764500000, chat: { id: Number(GROUP) }, from: { id: 1 }, text: 'كلام عادي' } });

function makeStorage(objects, options) {
  const opts = options || {};
  const writes = [];
  async function handle(url, init) {
    const target = new URL(String(url));
    if (target.hostname !== 'uzepglfimareggswjzlf.supabase.co' || !target.pathname.startsWith('/storage/v1/object/')) return null;
    const key = decodeURIComponent(target.pathname.replace('/storage/v1/object/haress-media/', ''));
    const method = (init && init.method) || 'GET';
    if (method === 'POST') {
      objects.set(key, Buffer.from(init.body));
      writes.push(key);
      return new Response('{}', { status: 200 });
    }
    if (opts.failRead && key === MANIFEST) return new Response('{"message":"upstream"}', { status: 503 });
    if (opts.throwRead && key === MANIFEST) throw new Error('fetch failed');
    const body = objects.get(key);
    if (!body) return new Response('{"statusCode":"404","error":"not_found","message":"Object not found","code":"NoSuchKey"}', { status: 400 });
    return new Response(body, { status: 200 });
  }
  return { handle, writes };
}

test('قراءة المانيفست الفاشلة (5xx) ما بتكتبش فهرس فاضي', async () => {
  const objects = new Map();
  const storage = makeStorage(objects, { failRead: true });
  await assert.rejects(() => processMediaUpdate(textUpdate(100), env, storage.handle));
  assert.equal(storage.writes.length, 0, 'مفيش أي كتابة على التخزين');
  assert.equal(objects.has(MANIFEST), false);
});

test('انقطاع الشبكة أثناء قراءة المانيفست ما بيكتبش فهرس فاضي', async () => {
  const objects = new Map();
  const storage = makeStorage(objects, { throwRead: true });
  await assert.rejects(() => processMediaUpdate(textUpdate(100), env, storage.handle));
  assert.equal(storage.writes.length, 0);
});

test('مانيفست مش JSON صالح ما بيتحوّلش لفهرس فاضي', async () => {
  const objects = new Map([[MANIFEST, Buffer.from('{oops')]]);
  const storage = makeStorage(objects);
  await assert.rejects(() => processMediaUpdate(textUpdate(100), env, storage.handle));
  assert.equal(storage.writes.length, 0);
  assert.equal(objects.get(MANIFEST).toString('utf8'), '{oops', 'الملف زي ما هو');
});

test('غياب المانيفست فعلًا (404) مسموح: أول كتابة بتنشئ الفهرس من غير نسخة احتياطية', async () => {
  const objects = new Map();
  const storage = makeStorage(objects);
  await processMediaUpdate(textUpdate(100), env, storage.handle);
  const manifest = JSON.parse(objects.get(MANIFEST).toString('utf8'));
  assert.equal(manifest.offset, 101);
  assert.deepEqual(manifest.items, []);
  assert.equal(storage.writes.includes(backupKey()), false, 'مفيش نسخة احتياطية لملف مش موجود');
});

test('النسخة الاحتياطية بتتكتب قبل أول تعديل في اليوم وبتحتفظ بالبايتات القديمة', async () => {
  const old = Buffer.from(JSON.stringify({ offset: 90, items: [item('11111111-1111-4111-8111-111111111111')] }));
  const objects = new Map([[MANIFEST, old]]);
  const storage = makeStorage(objects);
  await processMediaUpdate(textUpdate(100), env, storage.handle);
  assert.deepEqual(storage.writes, [backupKey(), MANIFEST], 'النسخة الاحتياطية الأول، وبعدها المانيفست');
  assert.equal(objects.get(backupKey()).toString('utf8'), old.toString('utf8'));
  const manifest = JSON.parse(objects.get(MANIFEST).toString('utf8'));
  assert.equal(manifest.items.length, 1, 'العناصر فضلت زي ما هي');
  assert.equal(manifest.offset, 101);
});

test('نسخة اليوم الواحد بتتكتب مرة واحدة مهما تكررت التحديثات', async () => {
  const old = Buffer.from(JSON.stringify({ offset: 90, items: [item('22222222-2222-4222-8222-222222222222')] }));
  const objects = new Map([[MANIFEST, old]]);
  const storage = makeStorage(objects);
  await processMediaUpdate(textUpdate(100), env, storage.handle);
  await processMediaUpdate(textUpdate(101), env, storage.handle);
  assert.deepEqual(storage.writes, [backupKey(), MANIFEST, MANIFEST]);
  assert.equal(objects.get(backupKey()).toString('utf8'), old.toString('utf8'), 'النسخة الاحتياطية ما اتغيرتش');
});

test('إعادة بناء الفهرس أثناء تحديث البوت بتندمج، مش بتتكتب فوقها نسخة قديمة', async () => {
  const existing = item('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const rebuilt = { ...item('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), objectKey: 'library/audio/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/a.mp3', fileUniqueId: 'recovered:x' };
  const objects = new Map([[MANIFEST, Buffer.from(JSON.stringify({ offset: null, items: [existing] }))]]);
  const storage = makeStorage(objects);
  let manifestReads = 0;
  const handle = async (url, init) => {
    const method = (init && init.method) || 'GET';
    if (method === 'GET' && String(url).includes(MANIFEST)) {
      manifestReads += 1;
      // The rebuild finishes after the bot read the index and before it writes.
      if (manifestReads === 2) {
        objects.set(MANIFEST, Buffer.from(JSON.stringify({ offset: null, items: [existing, rebuilt] })));
      }
    }
    return storage.handle(url, init);
  };
  await processMediaUpdate(textUpdate(300), env, handle);
  const written = JSON.parse(objects.get(MANIFEST).toString('utf8'));
  const ids = written.items.map((entry) => entry.id).sort();
  assert.deepEqual(ids, [existing.id, rebuilt.id].sort(), 'الصفّين موجودين: اللي أضافه البوت واللي أضافته إعادة البناء');
  const backup = JSON.parse(objects.get(backupKey()).toString('utf8'));
  assert.deepEqual(backup.items.map((entry) => entry.id).sort(), [existing.id, rebuilt.id].sort(), 'النسخة الاحتياطية من الحالة الأحدث');
});
