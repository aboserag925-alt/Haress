import test from 'node:test';
import assert from 'node:assert/strict';
import { memberArchiveItems } from './index.js';

/*
 * أرشيف المشتركين يجب أن يقرأ من فهرس الموقع نفسه (/v3/archive-audio.json) ويشير إلى صفحة
 * الدرس التي تشغّل التسجيل داخل الموقع، فلا يُقرأ من تيليجرام ولا يحمل رابطًا إليه.
 */

const ARCHIVE = {
  published: true,
  collections: [{ id: 'bukhari', title: 'صحيح البخاري', order: 1, kind: 'audio' }],
  items: [
    { release: true, file: 'majlis-105.mp3', title: 'مجلس صحيح البخاري رقم 1', collection: 'bukhari', number: 1, durationSeconds: 4526 },
    { identifier: 'sharh-sahih-muslim-alhares', file: 'muslim-01.mp3', title: 'مجلس صحيح مسلم رقم 1', collection: 'muslim', number: 1, durationSeconds: 3661 },
    { kind: 'video', youtubeId: 'aAggUKw5cLI', title: 'فيديو ليس صوتًا' },
    { release: true, file: 'بلا-عنوان.mp3', title: '   ' }
  ]
};

function envWith(body) {
  return {
    ASSETS: {
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === '/v3/archive-audio.json') {
          return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('not found', { status: 404 });
      }
    }
  };
}

test('أرشيف المشتركين يعرض الصوتيات من فهرس الموقع نفسه', async () => {
  const rows = await memberArchiveItems(envWith(ARCHIVE), 'https://horrass96.com');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.title), ['مجلس صحيح البخاري رقم 1', 'مجلس صحيح مسلم رقم 1']);
  assert.equal(rows[0].duration, '1:15:26');
  assert.equal(rows[0].by, 'د. خالد الحارس');
});

test('كل صف يفتح صفحة الدرس داخل الموقع ولا يشير إلى تيليجرام', async () => {
  const rows = await memberArchiveItems(envWith(ARCHIVE), 'https://horrass96.com');
  for (const row of rows) {
    assert.match(row.url, /^\/v3\/lesson\/[a-z0-9-]+$/);
    assert.doesNotMatch(JSON.stringify(row), /t\.me|telegram/i);
  }
});

test('فهرس مفقود أو معطّل يعطي قائمة فارغة بلا طلب خارجي', async () => {
  const env = { ASSETS: { async fetch() { return new Response('boom', { status: 500 }); } } };
  assert.deepEqual(await memberArchiveItems(env, 'https://horrass96.com'), []);
  assert.deepEqual(await memberArchiveItems({}, 'https://horrass96.com'), []);
});
