import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lessonSlugFromPath,
  ogImageSlugFromPath,
  slugForItem,
  archiveLessons,
  pickLesson,
  lessonHeadTags,
  injectLessonHead,
  resolveLesson,
  lessonPageRoute,
  lessonOgImageRoute,
  SITE_ORIGIN
} from './lesson-page.js';

const PAGE = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
  '<meta name="description" content="استراحة أهل الأثر — مجلس للعلم والذكر">' +
  '<meta property="og:type" content="website"><meta property="og:title" content="الموقع">' +
  '<meta property="og:image" content="https://hares.aboserag925.workers.dev/v3/hero-featured.jpg">' +
  '<meta name="twitter:card" content="summary_large_image"><title>الموقع</title></head><body>الصفحة</body></html>';

const ARCHIVE = {
  published: true,
  collections: [
    { id: 'bukhari', title: 'صحيح البخاري', order: 1 },
    { id: 'muslim', title: 'صحيح مسلم', order: 2 },
    { id: 'draft', title: 'مسودة', order: 99, hidden: true }
  ],
  items: [
    { release: true, file: 'majlis-008.mp3', title: 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر', sheikh: 'الدكتور خالد الحارس', group: 'مجلس قراءة صحيح البخاري', number: 52, durationSeconds: 5168, date: '2026-12-01', collection: 'bukhari' },
    { release: true, file: 'majlis-007.mp3', title: 'المجلس 52', number: 0, collection: 'draft' },
    { release: true, file: 'majlis-009.mp3', title: 'مقطع صوتي بلا مجموعة', number: 0, collection: 'muslim' },
    { kind: 'video', youtubeId: 'aAggUKw5cLI', title: 'مجلس صحيح مسلم رقم 54 · استراحة أهل الأثر', group: 'مجلس قراءة صحيح مسلم', number: 54, date: '2026-10-08', collection: 'muslim' }
  ]
};

function assets() {
  return {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === '/v3/') return new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/v3/archive-audio.json') return new Response(JSON.stringify(ARCHIVE), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response('not found', { status: 404 });
    }
  };
}

const env = { ASSETS: assets() };

describe('عنوان الدرس', () => {
  it('يُقرأ من المسار ولا يلتقط مسارات أخرى', () => {
    assert.equal(lessonSlugFromPath('/v3/lesson/majlis-008'), 'majlis-008');
    assert.equal(lessonSlugFromPath('/v3/lesson/youtube-aAggUKw5cLI/'), 'youtube-aAggUKw5cLI');
    assert.equal(lessonSlugFromPath('/v3/lesson/'), null);
    assert.equal(lessonSlugFromPath('/v3/library'), null);
    assert.equal(lessonSlugFromPath('/v3/lesson/../admin'), null);
    assert.equal(ogImageSlugFromPath('/api/og/lesson/majlis-008.jpg'), 'majlis-008');
    assert.equal(ogImageSlugFromPath('/api/og/lesson/majlis-008.png'), null);
  });

  it('نفس قاعدة المتصفح: الرابط من هوية المادة', () => {
    assert.equal(slugForItem({ id: 'release:majlis-111.mp3' }), 'majlis-111');
    assert.equal(slugForItem({ id: 'archive:my-ident/lesson one.mp3' }), 'archive-my-ident-lesson-one');
    assert.equal(slugForItem({ id: 'youtube:aAggUKw5cLI' }), 'youtube-aAggUKw5cLI');
    assert.equal(slugForItem({ id: '6D493A87-9FA9-4E3D-89EB-92F7BC2C7D44' }), '6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44');
    assert.equal(slugForItem(null), '');
  });

  it('الأرشيف: لا يظهر غير المنشور ولا مجموعة مسودة ولا مقطع بلا معرّف يوتيوب', () => {
    const lessons = archiveLessons(ARCHIVE);
    assert.deepEqual(lessons.map((item) => item.id), ['release:majlis-008.mp3', 'release:majlis-009.mp3', 'youtube:aAggUKw5cLI']);
    assert.equal(archiveLessons({ published: false, items: ARCHIVE.items }).length, 0);
    assert.equal(archiveLessons(null).length, 0);
    const video = lessons[2];
    assert.equal(video.kind, 'video');
    assert.equal(video.youtubeId, 'aAggUKw5cLI');
  });
});

describe('بيانات الدرس', () => {
  it('تُجمع من الأرشيف والمكتبة والمحاضرات وفيديو القناة', () => {
    const lessons = archiveLessons(ARCHIVE);
    assert.equal(pickLesson('majlis-008', { archive: lessons }).title, 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر');
    assert.equal(pickLesson('majlis-008', { archive: lessons }).section, 'صحيح البخاري');
    assert.equal(pickLesson('majlis-008', { archive: lessons }).series, 'مجلس قراءة صحيح البخاري');
    assert.equal(pickLesson('youtube-aAggUKw5cLI', { archive: lessons }).youtubeId, 'aAggUKw5cLI');
    assert.equal(pickLesson('6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', { library: [{ id: '6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', title: 'مادة المكتبة', kind: 'audio', categoryName: 'صوتيات', uploadedAt: '2026-11-01', url: '/api/library/files/6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44' }] }).title, 'مادة المكتبة');
    assert.equal(pickLesson('6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', { lecture: { id: '6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', title: 'محاضرة', category: 'دورة', starts_at: '2026-11-21T17:00:00+00:00' } }).section, 'دورة');
    assert.equal(pickLesson('youtube-ZZZZZZZZZZZ', { youtube: { id: 'ZZZZZZZZZZZ', title: 'فيديو القناة' } }).title, 'فيديو القناة');
    assert.equal(pickLesson('nope', { archive: lessons }), null);
  });
});

describe('رأس الصفحة وبطاقة المشاركة', () => {
  const meta = pickLesson('majlis-008', { archive: archiveLessons(ARCHIVE) });

  it('العنوان القانوني والصورة على نطاق الموقع لا على نطاق العامل', () => {
    const tags = lessonHeadTags(meta);
    assert.match(tags, /<link rel="canonical" href="https:\/\/horrass96\.com\/v3\/lesson\/majlis-008">/);
    assert.match(tags, /<meta property="og:url" content="https:\/\/horrass96\.com\/v3\/lesson\/majlis-008">/);
    assert.match(tags, /<meta property="og:image" content="https:\/\/horrass96\.com\/v3\/hero-featured\.jpg">/);
    assert.doesNotMatch(tags, /workers\.dev/);
    assert.match(tags, /<meta name="twitter:card" content="summary_large_image">/);
    assert.ok(tags.includes(SITE_ORIGIN));
  });

  it('صورة الدرس المرئي تُقدَّم من الموقع نفسه', () => {
    const video = pickLesson('youtube-aAggUKw5cLI', { archive: archiveLessons(ARCHIVE) });
    assert.match(lessonHeadTags(video), /og:image" content="https:\/\/horrass96\.com\/api\/og\/lesson\/youtube-aAggUKw5cLI\.jpg"/);
  });

  it('الرأس يُستبدل لا يُضاف: بطاقة واحدة فقط', () => {
    const html = injectLessonHead(PAGE, meta);
    assert.equal((html.match(/property="og:title"/g) || []).length, 1);
    assert.equal((html.match(/<title>/g) || []).length, 1);
    assert.equal((html.match(/name="description"/g) || []).length, 1);
    assert.equal((html.match(/name="twitter:card"/g) || []).length, 1);
    assert.doesNotMatch(html, /workers\.dev/);
    assert.ok(html.includes('مجلس صحيح البخاري رقم 52'));
    assert.ok(html.includes('<body>الصفحة</body>'));
  });

  it('علامات الاقتباس في العنوان لا تكسر الوسم', () => {
    const html = injectLessonHead(PAGE, { slug: 'x-1', title: 'درس "مهم" & <خاص>', description: '' });
    assert.ok(html.includes('content="درس &quot;مهم&quot; &amp; &lt;خاص&gt;"'));
  });
});

describe('مسار صفحة الدرس', () => {
  it('يعيد الصفحة نفسها برأس الدرس', async () => {
    const response = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/majlis-008'), env, async () => new Response('x', { status: 500 }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.match(response.headers.get('cache-control'), /max-age=300/);
    const html = await response.text();
    assert.ok(html.includes('مجلس صحيح البخاري رقم 52'));
    assert.ok(html.includes('<body>الصفحة</body>'));
  });

  it('درس غير موجود = 404 بصفحة الموقع', async () => {
    const response = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/nope-1'), env, async () => new Response('x', { status: 500 }));
    assert.equal(response.status, 404);
    assert.ok((await response.text()).includes('<body>الصفحة</body>'));
  });

  it('الطرق غير GET/HEAD مرفوضة، وغير مسار الدرس لا يُلمس', async () => {
    const post = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/majlis-008', { method: 'POST', body: '{}' }), env, async () => new Response('x'));
    assert.equal(post.status, 405);
    const other = await lessonPageRoute(new Request('https://horrass96.com/v3/library'), env, async () => new Response('x'));
    assert.equal(other, null);
    const head = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/majlis-008', { method: 'HEAD' }), env, async () => new Response('x'));
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  });

  it('فيديو القناة: العنوان من واجهة يوتيوب حين يتوفر المفتاح', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ items: [{ snippet: { title: 'شرح صحيح مسلم 38', description: '', publishedAt: '2026-08-09T10:00:00Z' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const keyed = { ASSETS: assets(), YOUTUBE_API_KEY: 'test-key' };
    const response = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/youtube-WTSeLwu3qI8'), keyed, fetchImpl);
    assert.equal(response.status, 200);
    assert.ok(calls[0].startsWith('https://www.googleapis.com/youtube/v3/videos'));
    assert.ok((await response.text()).includes('شرح صحيح مسلم 38'));
  });

  it('المصدر المتعطل لا يحوّل الصفحة إلى 404', async () => {
    const broken = {
      ASSETS: {
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (path === '/v3/') return new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
          throw new Error('offline');
        }
      }
    };
    const response = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/majlis-008'), broken, async () => new Response('x'));
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('<body>الصفحة</body>'));
  });
});

describe('صورة بطاقة المشاركة', () => {
  it('لفيديو يوتيوب تُنسخ الصورة إلى نطاق الموقع', async () => {
    const bytes = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]);
    const fetchImpl = async (url) => {
      assert.equal(String(url), 'https://i.ytimg.com/vi/aAggUKw5cLI/hqdefault.jpg');
      return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    };
    const response = await lessonOgImageRoute(new Request('https://horrass96.com/api/og/lesson/youtube-aAggUKw5cLI.jpg'), env, fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.match(response.headers.get('cache-control'), /max-age=86400/);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  });

  it('لدرس صوتي: تحويل إلى صورة الموقع', async () => {
    const response = await lessonOgImageRoute(new Request('https://horrass96.com/api/og/lesson/majlis-008.jpg'), env, async () => new Response('x'));
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/v3/hero-featured.jpg');
  });

  it('لا يُقبل مصدر آخر، والطرق غير GET/HEAD مرفوضة', async () => {
    const notYoutube = await lessonOgImageRoute(new Request('https://horrass96.com/api/og/lesson/nope-1.jpg'), env, async () => { throw new Error('must not be called'); });
    assert.equal(notYoutube.status, 302);
    const post = await lessonOgImageRoute(new Request('https://horrass96.com/api/og/lesson/majlis-008.jpg', { method: 'POST', body: '{}' }), env, async () => new Response('x'));
    assert.equal(post.status, 405);
  });
});

describe('حلّ الدرس', () => {
  it('يفرّق بين «غير موجود» و«تعذر التحقق»', async () => {
    const missing = await resolveLesson('majlis-008', { request: new Request('https://horrass96.com/v3/lesson/majlis-008'), env, fetchImpl: async () => new Response('x') });
    assert.equal(missing.state, 'found');
    const unknown = await resolveLesson('majlis-008', { request: new Request('https://horrass96.com/v3/lesson/majlis-008'), env: {}, fetchImpl: async () => new Response('x') });
    assert.equal(unknown.state, 'unknown');
    const notThere = await resolveLesson('nope-1', { request: new Request('https://horrass96.com/v3/lesson/nope-1'), env, fetchImpl: async () => new Response('x') });
    assert.equal(notThere.state, 'missing');
  });
});
