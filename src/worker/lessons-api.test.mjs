import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lessonsApiRoute,
  sitemapRoute,
  lessonUrl,
  normalizeText,
  durationLabel,
  youtubeLessons,
  thumbnailFor,
  readLibrary,
  lessonCatalog,
  hasPlayableMedia,
  parseIsoDuration,
  DEFAULT_SHEIKH,
  fromLectureRows
} from './lessons-api.js';

const ARCHIVE = {
  published: true,
  collections: [{ id: 'bukhari', title: 'صحيح البخاري', order: 1 }],
  items: [
    { release: true, file: 'majlis-008.mp3', title: 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر', sheikh: 'الدكتور خالد الحارس', group: 'مجلس قراءة صحيح البخاري', number: 52, durationSeconds: 5168, date: '2026-12-01', collection: 'bukhari', telegramId: 8 },
    { release: true, file: 'majlis-009.mp3', title: 'مجلس صحيح البخاري رقم 53 · استراحة أهل الأثر', sheikh: 'الدكتور خالد الحارس', group: 'مجلس قراءة صحيح البخاري', number: 53, durationSeconds: 3600, date: '2026-12-02', collection: 'bukhari' },
    { kind: 'video', youtubeId: 'aAggUKw5cLI', title: 'مجلس صحيح مسلم رقم 54 · استراحة أهل الأثر', group: 'مجلس قراءة صحيح مسلم', number: 54, date: '2026-10-08', collection: 'muslim' },
    { kind: 'video', youtubeId: 'sL3WCpcGkII', startSeconds: 770, title: 'مجلس صحيح مسلم رقم 72 · استراحة أهل الأثر', group: 'مجلس قراءة صحيح مسلم', number: 72, durationSeconds: 7168, collection: 'muslim' }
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

  it('درس يبدأ من منتصفه: رابط المشاهدة والتضمين يحملان بداية المجلس', async () => {
    const body = await (await call('/api/lesson/youtube-sL3WCpcGkII')).json();
    assert.equal(body.lesson.kind, 'video');
    assert.equal(body.lesson.mediaUrl, 'https://www.youtube.com/watch?v=sL3WCpcGkII&t=770s');
    assert.equal(body.lesson.embedUrl, 'https://www.youtube-nocookie.com/embed/sL3WCpcGkII?rel=0&start=770');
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

describe('حالة المصادر بدل [] صامتة', () => {
  const supabaseEnv = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role-key', SUPABASE_ANON_KEY: 'anon-key' };

  it('مكتبة بلا إعداد ترجع unconfigured بسبب واضح', async () => {
    const result = await readLibrary(new Request('https://horrass96.com/api/lesson/x'), {}, async () => new Response('x', { status: 500 }));
    assert.equal(result.state, 'unconfigured');
    assert.deepEqual(result.items, []);
    assert.match(result.detail, /SUPABASE/);
  });

  it('رفض RLS (403) يظهر كـdenied ويُكتب في اللوج مرة واحدة لا مع كل طلب', async () => {
    const warnings = [];
    const original = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const fetchImpl = async () => new Response('denied', { status: 403 });
      const first = await readLibrary(new Request('https://horrass96.com/api/lesson/x'), supabaseEnv, fetchImpl);
      const second = await readLibrary(new Request('https://horrass96.com/api/lesson/y'), supabaseEnv, fetchImpl);
      assert.equal(first.state, 'denied');
      assert.equal(second.state, 'denied');
      assert.match(first.detail, /403/);
      assert.equal(warnings.filter((line) => line.includes('library -> denied')).length, 1);
    } finally {
      console.warn = original;
    }
  });

  it('انقطاع الشبكة يظهر كـnetwork لا كـ«مكتبة فاضية»', async () => {
    const fetchImpl = async () => { throw new Error('fetch failed'); };
    const result = await readLibrary(new Request('https://horrass96.com/api/lesson/x'), supabaseEnv, fetchImpl);
    assert.equal(result.state, 'network');
    assert.match(result.detail, /fetch failed/);
  });

  it('مانيفست تالف يظهر كـinvalid', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ items: [{ id: 'bad' }] }), { status: 200 });
    const result = await readLibrary(new Request('https://horrass96.com/api/lesson/x'), supabaseEnv, fetchImpl);
    assert.equal(result.state, 'invalid');
  });

  it('المحاضرات بلا إعداد لا تُعرض كأنها فاضية', async () => {
    const catalog = await lessonCatalog(new Request('https://horrass96.com/api/lessons/search?q=x'), env, async () => new Response('x'), options);
    assert.equal(catalog.sources.library.state, 'unconfigured');
    assert.equal(catalog.sources.lectures.state, 'unconfigured');
    assert.equal(catalog.sources.youtube.state, 'ok');
  });

  it('/api/lessons/health يعلن سبب كل مصدر بلا أي سر', async () => {
    const response = await lessonsApiRoute(new Request('https://horrass96.com/api/lessons/health'), env, async () => new Response('x'), options);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.sources.library.state, 'unconfigured');
    assert.equal(body.sources.lectures.state, 'unconfigured');
    assert.equal(body.sources.youtube.state, 'ok');
    assert.equal(typeof body.lessons, 'number');
    assert.ok(!JSON.stringify(body).includes('service-role-key'));
  });

  it('المصادر السليمة تعطي health أخضر', async () => {
    const fetchImpl = async () => new Response(JSON.stringify([]), { status: 200 });
    const healthyEnv = { ...supabaseEnv, SUPABASE_SERVICE_ROLE_KEY: '' };
    const response = await lessonsApiRoute(new Request('https://horrass96.com/api/lessons/health'), healthyEnv, fetchImpl, options);
    const body = await response.json();
    assert.equal(body.sources.lectures.state, 'empty');
    assert.equal(body.sources.library.state, 'unconfigured');
  });
});

describe('اسم الشيخ والمدة من المصدر', () => {
  it('مدة يوتيوب تُترجم من ISO 8601 ولا تُخمَّن', () => {
    assert.equal(parseIsoDuration('PT1H26M8S'), 5168);
    assert.equal(parseIsoDuration('PT45M'), 2700);
    assert.equal(parseIsoDuration('PT0S'), 0);
    assert.equal(parseIsoDuration(''), 0);
    assert.equal(parseIsoDuration('غير معروف'), 0);
    assert.equal(parseIsoDuration(300), 300);
  });

  it('فيديو القناة يحمل اسم الشيخ ومدة من المصدر', () => {
    const lessons = youtubeLessons([
      { id: 'WTSeLwu3qI8', title: 'شرح صحيح مسلم 38', published: '2026-08-09', series: 'muslim', episode: 38, duration: 'PT1H2M3S' }
    ], [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم' }]);
    assert.equal(lessons[0].sheikh, DEFAULT_SHEIKH);
    assert.equal(lessons[0].durationSeconds, 3723);
  });

  it('اسم الشيخ المذكور في المصدر يُحترم، والمفقود يأخذ الشيخ صاحب المنصة', () => {
    const rows = fromLectureRows([
      { id: '11111111-1111-1111-1111-111111111111', title: 'محاضرة', sheikh: 'ضيف', duration_seconds: 1800, recording_url: 'https://example.com/a.mp3' },
      { id: '22222222-2222-2222-2222-222222222222', title: 'محاضرة بلا اسم', sheikh: '', duration_seconds: 0 }
    ]);
    assert.equal(rows[0].sheikh, 'ضيف');
    assert.equal(rows[0].durationSeconds, 1800);
    assert.equal(rows[1].sheikh, DEFAULT_SHEIKH);
    assert.equal(rows[1].durationSeconds, 0);
  });
});

describe('sitemap لا يدرج درسًا بلا وسائط', () => {
  it('يستبعد المحاضرة التي لا ملف لها ويعلن العدد في هيدر', async () => {
    const lectureEnv = {
      ...env,
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key'
    };
    const fetchImpl = async (url) => {
      if (String(url).includes('/rest/v1/lectures')) {
        return new Response(JSON.stringify([
          { id: '11111111-1111-1111-1111-111111111111', title: 'محاضرة بلا وسائط', description: '', starts_at: '2026-11-01', category: 'عقيدة', sheikh: '', recording_url: null, stream_url: null, content_type: 'document', duration_seconds: null },
          { id: '22222222-2222-2222-2222-222222222222', title: 'محاضرة بصوت', description: '', starts_at: '2026-11-02', category: 'عقيدة', sheikh: '', recording_url: 'https://example.com/a.mp3', stream_url: null, content_type: 'audio', duration_seconds: 600 }
        ]), { status: 200 });
      }
      return new Response('x', { status: 500 });
    };
    const response = await sitemapRoute(new Request('https://horrass96.com/sitemap.xml'), lectureEnv, fetchImpl, options);
    const xml = await response.text();
    assert.equal(response.headers.get('x-sitemap-skipped-no-media'), '1');
    assert.ok(!xml.includes('/v3/lesson/11111111-1111-1111-1111-111111111111'));
    assert.ok(xml.includes('/v3/lesson/22222222-2222-2222-2222-222222222222'));
    assert.equal(hasPlayableMedia({ title: 'بلا وسائط' }), false);
    assert.equal(hasPlayableMedia({ youtubeId: 'WTSeLwu3qI8' }), true);
    assert.equal(hasPlayableMedia({ audioUrl: '/audio/a.mp3' }), true);
  });
});

describe('خريطة الموقع: عدد صفحات الفهرس وقابلية التخزين', () => {
  const emptyEnv = {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ASSETS: {
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === '/v3/archive-audio.json') return new Response(JSON.stringify({ published: true, items: [] }), { status: 200 });
        return new Response('not found', { status: 404 });
      }
    }
  };
  /* قراءة المكتبة تطلب manifest من التخزين، والمحاضرات من REST؛ الاثنان فارغان هنا. */
  const supabaseEmpty = async (url) => new Response(String(url).includes('/rest/v1/lectures') ? '[]' : '{"items":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  const videos = (count, duplicate) => {
    const items = [];
    for (let i = 0; i < count; i += 1) {
      items.push({ id: 'v' + String(i).padStart(10, '0'), title: 'درس رقم ' + i, published: '2026-01-01', series: 'muslim' });
    }
    if (duplicate) items.push({ ...items[0] });
    return items;
  };

  it('صفحات الفهرس تُعدّ بعد إزالة التكرار، فلا تُعلن صفحة غير موجودة', async () => {
    const list = videos(100, true);
    const opts = { channelId: 'UCV5OsYvO1DU44VcmhYSIe7w', loadYoutube: async () => ({ items: list, series: [{ id: 'muslim', name: 'صحيح مسلم' }] }) };
    const response = await sitemapRoute(new Request('https://horrass96.com/sitemap.xml'), emptyEnv, supabaseEmpty, opts);
    const xml = await response.text();
    const locs = xml.match(/<loc>[^<]*<\/loc>/g) || [];
    const lessonLocs = locs.filter((loc) => loc.includes('/v3/lesson/'));
    assert.equal(lessonLocs.length, 100, 'الرابط المكرر يظهر مرة واحدة');
    assert.equal(new Set(lessonLocs).size, 100);
    assert.ok(xml.includes('<loc>https://horrass96.com/v3/lessons</loc>'), 'صفحة فهرس واحدة فقط');
    assert.ok(!xml.includes('/v3/lessons/page/2'), 'مفيش صفحة فهرس تانية لدرس واحد مكرر');
    assert.equal(response.headers.get('x-sitemap-complete'), '1');
  });

  it('مصدر ناقص لا يُخزَّن طويلًا، فلا تُثبَّت خريطة ناقصة في كاش جوجل', async () => {
    const opts = { channelId: 'UCV5OsYvO1DU44VcmhYSIe7w', loadYoutube: async () => { throw new Error('quota'); } };
    const response = await sitemapRoute(new Request('https://horrass96.com/sitemap.xml'), emptyEnv, supabaseEmpty, opts);
    assert.equal(response.headers.get('x-sitemap-complete'), '0');
    assert.match(response.headers.get('cache-control'), /max-age=120/);
  });
});
