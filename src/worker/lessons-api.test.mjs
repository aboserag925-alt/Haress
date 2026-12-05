import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lessonsApiRoute,
  sitemapRoute,
  lessonUrl,
  normalizeText,
  durationLabel,
  youtubeLessons,
  thumbnailFor
} from './lessons-api.js';

const ARCHIVE = {
  published: true,
  collections: [{ id: 'bukhari', title: 'صحيح البخاري', order: 1 }],
  items: [
    { release: true, file: 'majlis-008.mp3', title: 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر', sheikh: 'الدكتور خالد الحارس', group: 'مجلس قراءة صحيح البخاري', number: 52, durationSeconds: 5168, date: '2026-12-01', collection: 'bukhari', telegramId: 8 },
    { release: true, file: 'majlis-009.mp3', title: 'مجلس صحيح البخاري رقم 53 · استراحة أهل الأثر', sheikh: 'الدكتور خالد الحارس', group: 'مجلس قراءة صحيح البخاري', number: 53, durationSeconds: 3600, date: '2026-12-02', collection: 'bukhari' },
    { kind: 'video', youtubeId: 'aAggUKw5cLI', title: 'مجلس صحيح مسلم رقم 54 · استراحة أهل الأثر', group: 'مجلس قراءة صحيح مسلم', number: 54, date: '2026-10-08', collection: 'muslim' }
  ]
};

const env = {
  ASSETS: {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === '/v3/archive-audio.json') return new Response(JSON.stringify(ARCHIVE), { status: 200 });
      return new Response('not found', { status: 404 });
    }
  }
};

const options = {
  channelId: 'UCV5OsYvO1DU44VcmhYSIe7w',
  loadYoutube: async () => ({
    items: [
      { id: 'WTSeLwu3qI8', title: 'شرح صحيح مسلم 38', published: '2026-08-09', series: 'muslim', episode: 38 },
      { id: 'LzZ4qIDRWJY', title: 'مجلس قراءة صحيح البخاري 147', published: '2026-02-05', series: 'bukhari', episode: 147 }
    ],
    series: [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم' }, { id: 'bukhari', name: 'قراءة وشرح صحيح البخاري' }]
  })
};

const call = (path, init) => lessonsApiRoute(new Request('https://horrass96.com' + path, init), env, async () => new Response('x', { status: 500 }), options);

describe('أدوات الواجهة', () => {
  it('رابط الدرس دائمًا على نطاق الموقع', () => {
    assert.equal(lessonUrl('majlis-008'), 'https://horrass96.com/v3/lesson/majlis-008');
  });
  it('تبسيط النص يتجاهل الحركات وصيغ الألف والتاء', () => {
    assert.equal(normalizeText('صَحِيحُ البُخَارِيّ'), normalizeText('صحيح البخاري'));
    assert.equal(normalizeText('إمام'), normalizeText('امام'));
    assert.equal(normalizeText('صلاة'), normalizeText('صلاه'));
  });
  it('المدة تُنسَّق بالساعات والدقائق', () => {
    assert.equal(durationLabel(5168), '1:26:08');
    assert.equal(durationLabel(313), '5:13');
    assert.equal(durationLabel(0), '');
  });
  it('فيديو القناة يأخذ اسم مجموعته من قائمة المجموعات', () => {
    const [video] = youtubeLessons([{ id: 'WTSeLwu3qI8', title: 'شرح صحيح مسلم 38', published: '2026-08-09', series: 'muslim', episode: 38 }], [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم' }]);
    assert.equal(video.collection, 'muslim');
    assert.equal(video.section, 'قراءة وشرح صحيح مسلم');
    assert.equal(video.number, 38);
    assert.equal(thumbnailFor({ slug: 'youtube-WTSeLwu3qI8', youtubeId: 'WTSeLwu3qI8' }), 'https://horrass96.com/api/og/lesson/youtube-WTSeLwu3qI8.jpg');
    assert.equal(thumbnailFor({ slug: 'majlis-008' }), 'https://horrass96.com/v3/hero-featured.jpg');
  });
});

describe('GET /api/lesson/<id>', () => {
  it('يعيد الدرس بكل ما تحتاجه البطاقة والصفحة', async () => {
    const response = await call('/api/lesson/majlis-008');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /max-age=300/);
    const body = await response.json();
    assert.equal(body.lesson.slug, 'majlis-008');
    assert.equal(body.lesson.url, 'https://horrass96.com/v3/lesson/majlis-008');
    assert.equal(body.lesson.title, 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر');
    assert.equal(body.lesson.category, 'صحيح البخاري');
    assert.equal(body.lesson.series, 'مجلس قراءة صحيح البخاري');
    assert.equal(body.lesson.sheikh, 'الدكتور خالد الحارس');
    assert.equal(body.lesson.durationSeconds, 5168);
    assert.equal(body.lesson.duration, '1:26:08');
    assert.equal(body.lesson.publishedAt, '2026-12-01');
    assert.equal(body.lesson.mediaUrl, 'https://horrass96.com/audio/majlis-008.mp3');
    assert.equal(body.lesson.sourceUrl, 'https://t.me/horaseosona/8');
    assert.equal(body.lesson.thumbnail, 'https://horrass96.com/v3/hero-featured.jpg');
    assert.deepEqual(body.share, {
      url: 'https://horrass96.com/v3/lesson/majlis-008',
      title: 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر',
      description: body.share.description,
      image: 'https://horrass96.com/v3/hero-featured.jpg',
      type: 'article',
      siteName: 'استراحة أهل الأثر'
    });
    assert.ok(body.share.description.length > 0);
  });

  it('الدروس ذات الصلة من نفس المجموعة، وكل واحدة برابطها', async () => {
    const body = await (await call('/api/lesson/majlis-008')).json();
    assert.ok(Array.isArray(body.lesson.related));
    const slugs = body.lesson.related.map((item) => item.slug);
    assert.ok(slugs.includes('majlis-009'));
    assert.ok(!slugs.includes('majlis-008'));
    body.lesson.related.forEach((item) => {
      assert.equal(item.url, 'https://horrass96.com/v3/lesson/' + item.slug);
    });
  });

  it('درس مرئي: رابط المشاهدة والتضمين وصورة البطاقة', async () => {
    const body = await (await call('/api/lesson/youtube-aAggUKw5cLI')).json();
    assert.equal(body.lesson.kind, 'video');
    assert.equal(body.lesson.mediaUrl, 'https://www.youtube.com/watch?v=aAggUKw5cLI');
    assert.equal(body.lesson.embedUrl, 'https://www.youtube-nocookie.com/embed/aAggUKw5cLI?rel=0');
    assert.equal(body.lesson.thumbnail, 'https://horrass96.com/api/og/lesson/youtube-aAggUKw5cLI.jpg');
  });

  it('غير الموجود 404، والطريقة غير GET 405', async () => {
    assert.equal((await call('/api/lesson/nope-1')).status, 404);
    const post = await call('/api/lesson/majlis-008', { method: 'POST', body: '{}' });
    assert.equal(post.status, 405);
  });
});

describe('GET /api/lessons/search', () => {
  it('كل نتيجة تحمل رابط صفحتها لا عنوانها فقط', async () => {
    const response = await call('/api/lessons/search?q=' + encodeURIComponent('البخاري'));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.count > 0);
    assert.ok(body.count <= 10);
    body.results.forEach((item) => {
      assert.equal(item.url, 'https://horrass96.com/v3/lesson/' + item.slug);
      assert.ok(item.title.length > 0);
    });
    assert.ok(body.results.some((item) => item.slug === 'majlis-008'));
  });

  it('البحث يتجاوز الحركات ويجد في المجموعة والاسم', async () => {
    const body = await (await call('/api/lessons/search?q=' + encodeURIComponent('صحيح مسلم'))).json();
    assert.ok(body.results.some((item) => item.slug === 'youtube-aAggUKw5cLI'));
    assert.ok(body.results.some((item) => item.slug === 'youtube-WTSeLwu3qI8'));
  });

  it('حد النتائج محترم، والاستعلام القصير مرفوض', async () => {
    const many = await (await call('/api/lessons/search?q=' + encodeURIComponent('مجلس') + '&limit=1')).json();
    assert.equal(many.results.length, 1);
    assert.ok(many.total >= many.count);
    const short = await call('/api/lessons/search?q=' + encodeURIComponent('م'));
    assert.equal(short.status, 400);
  });
});

describe('GET /sitemap.xml', () => {
  it('يحمل الصفحات الثابتة وكل صفحة درس', async () => {
    const response = await sitemapRoute(new Request('https://horrass96.com/sitemap.xml'), env, async () => new Response('x'), options);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/xml/);
    const xml = await response.text();
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.ok(xml.includes('<loc>https://horrass96.com/v3/</loc>'));
    assert.ok(xml.includes('<loc>https://horrass96.com/v3/library</loc>'));
    assert.ok(xml.includes('<loc>https://horrass96.com/v3/lesson/majlis-008</loc>'));
    assert.ok(xml.includes('<loc>https://horrass96.com/v3/lesson/youtube-WTSeLwu3qI8</loc>'));
    assert.ok(xml.includes('<lastmod>2026-12-01</lastmod>'));
    assert.ok(!xml.includes('/v3/lesson/majlis-008</loc><loc>'));
  });

  it('مسار آخر لا يُلمس، والطرق غير GET مرفوضة', async () => {
    assert.equal(await sitemapRoute(new Request('https://horrass96.com/robots.txt'), env, async () => new Response('x'), options), null);
    const post = await sitemapRoute(new Request('https://horrass96.com/sitemap.xml', { method: 'POST', body: '{}' }), env, async () => new Response('x'), options);
    assert.equal(post.status, 405);
  });
});
