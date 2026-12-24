import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  renderLessonPageHtml,
  lessonBodyHtml,
  lessonNeighbors,
  lessonMetaLine,
  lessonLinksHtml,
  durationLabel,
  safeMediaUrl,
  SITE_ORIGIN
} from './lesson-page.js';

import { resetYoutubeSnapshotCache } from './youtube-snapshot.js';

/* القالب الحقيقي: الاختبار يقيس ما يخرج للزاحف من نفس الملف الذي يُنشر. */
const REAL_SHELL = readFileSync(new URL('../../app/v3/index.html', import.meta.url), 'utf8');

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
    assert.ok(html.includes('<body>الصفحة'));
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
    assert.ok(html.includes('<body class="is-lesson-page">الصفحة'));
  });

  it('درس غير موجود = 404 بصفحة الموقع', async () => {
    const response = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/nope-1'), env, async () => new Response('x', { status: 500 }));
    assert.equal(response.status, 404);
    const html = await response.text();
    assert.ok(html.includes('<body class="is-lesson-page">الصفحة'));
    assert.ok(html.includes('الدرس غير موجود'));
    assert.match(html, /<meta name="robots" content="noindex,follow">/);
    assert.ok(!html.includes('أشرف الأعمال قاطبةً'));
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

  it('المصدر المتعطل لا يحوّل الصفحة إلى 404، ويردّ 503 مؤقتًا بدل صفحة مستبعدة', async () => {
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
    assert.equal(response.status, 503, 'الصفحة القائمة لا تختفي من الفهرسة لأن مصدرًا تعطل' );
    assert.equal(response.headers.get('Retry-After'), '300');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok((await response.text()).includes('<body class="is-lesson-page">الصفحة'));
  });

  it('فيديو القناة يُفتح من اللقطة المنشورة حين يفشل نداء يوتيوب', async () => {
    resetYoutubeSnapshotCache();
    const snapshot = {
      channelId: 'UCV5OsYvO1DU44VcmhYSIe7w',
      series: [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم' }],
      items: [{ id: 'WTSeLwu3qI8', title: 'شرح صحيح مسلم 38', published: '2026-08-09', durationSeconds: 2954, series: 'muslim', episode: 38 }]
    };
    const withSnapshot = {
      ASSETS: {
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (path === '/v3/') return new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
          if (path === '/v3/archive-audio.json') return new Response(JSON.stringify(ARCHIVE), { status: 200, headers: { 'Content-Type': 'application/json' } });
          if (path === '/v3/youtube-archive.json') return new Response(JSON.stringify(snapshot), { status: 200, headers: { 'Content-Type': 'application/json' } });
          return new Response('not found', { status: 404 });
        }
      }
    };
    const failing = async () => { throw new Error('youtube down'); };
    const response = await lessonPageRoute(new Request('https://horrass96.com/v3/lesson/youtube-WTSeLwu3qI8'), withSnapshot, failing);
    assert.equal(response.status, 200, 'الفيديو في اللقطة صفحته قائمة ولو فشل نداء يوتيوب');
    const html = await response.text();
    assert.ok(html.includes('شرح صحيح مسلم 38'));
    assert.ok(!/noindex/.test(html), 'صفحة فيها مادة لا تُستبعد من الفهرسة');
    resetYoutubeSnapshotCache();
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

describe('جسم الدرس يُكتب على السيرفر', () => {
  const lessons = archiveLessons({
    published: true,
    collections: [{ id: 'bukhari', title: 'صحيح البخاري' }, { id: 'muslim', title: 'صحيح مسلم' }],
    items: [
      { release: true, file: 'majlis-008.mp3', title: 'مجلس صحيح البخاري رقم 52', group: 'مجلس قراءة صحيح البخاري', number: 52, durationSeconds: 5168, date: '2026-12-01', collection: 'bukhari' },
      { release: true, file: 'majlis-007.mp3', title: 'مجلس صحيح البخاري رقم 51', group: 'مجلس قراءة صحيح البخاري', number: 51, durationSeconds: 3600, date: '2026-11-24', collection: 'bukhari' },
      { release: true, file: 'majlis-009.mp3', title: 'مجلس صحيح مسلم رقم 1', group: 'مجلس قراءة صحيح مسلم', number: 1, durationSeconds: 2400, date: '2026-11-20', collection: 'muslim' }
    ]
  });
  const meta = pickLesson('majlis-008', { archive: lessons });
  const page = renderLessonPageHtml(REAL_SHELL, meta, lessons);

  it('H1 واحد بعنوان الدرس، ولا H1 الرئيسية', () => {
    const h1 = Array.from(page.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)).map((match) => match[1].replace(/<[^>]+>/g, '').trim());
    assert.deepEqual(h1, ['مجلس صحيح البخاري رقم 52']);
    assert.doesNotMatch(page, /id="welcomeTitle"/);
  });

  it('نص الرئيسية محذوف من الصفحة المولّدة', () => {
    assert.doesNotMatch(page, /id="dailyHome"/);
    assert.ok(!page.includes('المجلس العلمي<br>'), 'عنوان الرئيسية');
    assert.ok(!page.includes('أشرف الأعمال قاطبةً'), 'شعار المجلس');
    assert.ok(!page.includes('أبواب المجلس'), 'أقسام الموقع');
  });

  it('المشغل: وسم audio بمصدر التسجيل، بلا جافاسكربت', () => {
    assert.match(page, /<audio[^>]*src="\/audio\/majlis-008\.mp3"[^>]*>/);
    assert.match(page, /<audio[^>]*controls/);
  });

  it('السلسلة والتاريخ والمدة في سطر واحد', () => {
    const line = /<p class="lesson-meta" id="lessonMeta">([^<]*)<\/p>/.exec(page);
    assert.ok(line, 'سطر بيانات الدرس');
    assert.ok(line[1].includes('صحيح البخاري'));
    assert.ok(line[1].includes('مجلس قراءة صحيح البخاري'));
    assert.ok(line[1].includes('1:26:08'));
  });

  it('السابق والتالي داخل نفس السلسلة', () => {
    const pair = lessonNeighbors(lessons, meta);
    assert.equal(pair.previous && pair.previous.title, 'مجلس صحيح البخاري رقم 51');
    assert.equal(pair.next, null);
    assert.ok(page.includes('المجلس السابق'));
    assert.ok(page.includes('/v3/lesson/majlis-007'));
  });

  it('noscript بقائمة روابط الدروس', () => {
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(page);
    assert.ok(noscript, 'قائمة noscript');
    assert.ok(noscript[1].includes('/v3/lesson/majlis-009'));
    assert.ok(noscript[1].includes('/v3/lessons'));
    assert.ok(noscript[1].includes('/v3/library'));
  });

  it('قسم الدرس مفتوح وجسمه ظاهر بلا hidden', () => {
    const section = /<section[^>]*id="lesson"[^>]*>/.exec(page)[0];
    assert.doesNotMatch(section, /\shidden/);
    const body = /<div[^>]*id="lessonBody"[^>]*>/.exec(page)[0];
    assert.doesNotMatch(body, /\shidden/);
    assert.doesNotMatch(page, /جارٍ تحميل الدرس/);
  });

  it('لا يقبل رابط وسائط إلا https أو مسار الموقع', () => {
    assert.equal(safeMediaUrl('javascript:alert(1)'), '');
    assert.equal(safeMediaUrl('http://example.com/a.mp3'), '');
    assert.equal(safeMediaUrl('//example.com/a.mp3'), '');
    assert.equal(safeMediaUrl('/audio/a.mp3'), '/audio/a.mp3');
    assert.equal(safeMediaUrl('https://archive.org/a.mp3'), 'https://archive.org/a.mp3');
  });

  it('المدة تُقرأ كما يقرأها الزائر', () => {
    assert.equal(durationLabel(5168), '1:26:08');
    assert.equal(durationLabel(95), '1:35');
    assert.equal(durationLabel(0), '');
  });

  it('فيديو يوتيوب: إطار من نطاق no-cookie ورابط المصدر', () => {
    const archive = archiveLessons(ARCHIVE);
    const video = pickLesson('youtube-aAggUKw5cLI', { archive });
    const html = lessonBodyHtml(video, archive);
    assert.match(html, /youtube-nocookie\.com\/embed\/aAggUKw5cLI/);
    assert.match(html, /youtube\.com\/watch\?v=aAggUKw5cLI/);
  });

  it('الصفحة تحمل مكان شريط مسار التعلّم فارغًا ومخفيًا بعد المشغل', () => {
    const archive = archiveLessons(ARCHIVE);
    const video = pickLesson('youtube-aAggUKw5cLI', { archive });
    const html = lessonBodyHtml(video, archive);
    assert.match(html, /<div class="lesson-path" id="lessonPath" hidden><\/div>/);
    assert.ok(html.indexOf('id="lessonPlayer"') < html.indexOf('id="lessonPath"'));
    assert.ok(html.indexOf('id="lessonPath"') < html.indexOf('id="lessonDesc"'));
  });

  it('درس بلا وسائط: ملاحظة صريحة لا مشغل مزيّف', () => {
    const html = lessonBodyHtml({ slug: 'x-1', title: 'درس بلا تسجيل' }, []);
    assert.match(html, /لم يُرفق تسجيل/);
    assert.doesNotMatch(html, /<audio/);
  });

  it('قائمة الروابط لا تُكتب حين لا دروس', () => {
    assert.equal(lessonLinksHtml([], 'دروس أخرى'), '');
  });
});
