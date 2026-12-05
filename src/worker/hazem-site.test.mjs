import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleRequest } from './index.js';
import { hazemBase } from './hazem-site.js';

const data = JSON.parse(fs.readFileSync(new URL('../../app/hazem/archive.json', import.meta.url), 'utf8'));
const site = JSON.parse(fs.readFileSync(new URL('../../app/hazem/site.json', import.meta.url), 'utf8'));
const sample = data.videos[0];
const ASSET_ROOT = new URL('../../app/', import.meta.url);

function envWith({ archive = data, config = site, hosts = '' } = {}) {
  return {
    HAZEM_HOSTS: hosts,
    ASSETS: {
      async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === '/hazem/archive.json') {
          return new Response(JSON.stringify(archive), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (path === '/hazem/site.json') {
          return new Response(JSON.stringify(config), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        try {
          const file = fs.readFileSync(new URL('.' + path, ASSET_ROOT));
          return new Response(file, { status: 200 });
        } catch {
          return new Response('missing', { status: 404 });
        }
      }
    }
  };
}
const noFetch = async () => { throw new Error('unexpected network call'); };

async function get(path, env = envWith(), host = 'site.example') {
  return handleRequest(new Request('https://' + host + path), env, noFetch);
}

describe('أرشيف د/ حازم طه إسماعيل — النسخة الإنتاجية', () => {
  it('البيانات كاملة: 381 حلقة بكل حقولها', () => {
    assert.equal(data.count, data.videos.length);
    assert.equal(data.videos.length, 381);
    for (const video of data.videos) {
      assert.ok(Number.isInteger(video.id) && video.id > 0, 'id: ' + video.id);
      assert.ok(typeof video.t === 'string' && video.t.trim().length > 5, 'title: ' + video.id);
      assert.match(video.img, /^https:\/\/daliel\.net\//);
      assert.match(video.d, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(video.yt || /^https:\/\//.test(video.src), 'source: ' + video.id);
    }
    assert.equal(new Set(data.videos.map((v) => v.id)).size, data.videos.length, 'لا معرفات مكررة');
  });

  it('الغلاف: 381 رابط حلقة، بحث وتصفية، وبيانات SEO كاملة', async () => {
    const r = await get('/hazem');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('Content-Type'), /text\/html/);
    const html = await r.text();
    for (const video of data.videos) {
      assert.ok(html.includes('/hazem/lesson/' + video.id), 'رابط الحلقة ' + video.id);
    }
    assert.equal((html.match(/class="card"/g) || []).length, 381, 'كل الحلقات ظاهرة في الصفحة');
    assert.ok(html.includes('id="q"'), 'خانة البحث');
    assert.ok(html.includes('data-kind="year"'), 'تصفية السنوات');
    assert.ok(html.includes('data-kind="series"'), 'تصفية السلاسل');
    assert.ok(html.includes('<link rel="canonical" href="https://site.example/hazem/">'), 'canonical');
    assert.ok(html.includes('property="og:title"'), 'og:title');
    assert.ok(html.includes('property="og:image" content="https://site.example/hazem/portrait.jpg"'), 'og:image');
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), 'twitter card');
    assert.ok(html.includes('"@type":"WebSite"'), 'JSON-LD WebSite');
    assert.ok(html.includes('"@type":"Person"'), 'JSON-LD Person');
    assert.ok(html.includes('SearchAction'), 'بحث في الموقع للفهرسة');
    assert.ok(html.includes('href="/hazem/styles.css"'), 'ملف التنسيقات');
    // المعاينة على مضيف المنصة تُترك بلا فهرسة حتى لا تنافس دومين الشيخ؛
    // وعلى الدومين المخصص تصبح قابلة للفهرسة بنفس الكود (اختبار الدومين أدناه).
    assert.ok(html.includes('name="robots" content="noindex,follow'), 'المعاينة بلا فهرسة');
    assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
  });

  it('لا أثر لهوية حارس ولا بانر العرض التجريبي', async () => {
    const pages = ['/hazem', '/hazem/about', '/hazem/series/qala-shia', '/hazem/lesson/' + sample.id];
    for (const path of pages) {
      const html = await (await get(path)).text();
      for (const forbidden of ['أهل الأثر', 'عرض تجريبي', 'غير منشور', 'horrass96', 'hero-featured', '#08251A', '#C9A227', '/icons/icon-192.png', 'الشيخ خالد الحارس']) {
        assert.ok(!html.includes(forbidden), path + ' ما زال يحتوي: ' + forbidden);
      }
    }
  });

  it('كل صفحة حلقة: عنوان ووصف وصورة وبطاقة مشاركة وJSON-LD', async () => {
    const ids = data.videos.map((v) => v.id);
    const probe = [ids[0], ids[1], ids[Math.floor(ids.length / 2)], ids[ids.length - 1]];
    for (const id of probe) {
      const video = data.videos.find((v) => v.id === id);
      const r = await get('/hazem/lesson/' + id);
      assert.equal(r.status, 200, 'حلقة ' + id);
      const html = await r.text();
      assert.ok(html.includes('<title>'), 'title');
      assert.match(html, /<title>[^<]*<\/title>/);
      assert.ok(html.includes('name="description" content="'), 'description');
      assert.ok(html.includes('property="og:image" content="' + video.img + '"'), 'og:image للحلقة');
      assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), 'twitter card');
      assert.ok(html.includes('property="og:type" content="video.other"'), 'og:type');
      assert.ok(html.includes('"@type":"VideoObject"'), 'VideoObject');
      assert.ok(html.includes('"uploadDate":"' + video.d + '"'), 'uploadDate');
      assert.ok(html.includes('"@type":"BreadcrumbList"'), 'breadcrumb');
      assert.ok(html.includes('rel="canonical" href="https://site.example/hazem/lesson/' + id + '"'), 'canonical');
      if (video.yt) assert.ok(html.includes('youtube-nocookie.com/embed/' + video.yt), 'المشغل');
    }
  });

  it('حلقة غير موجودة 404، وصفحة 404 عربية', async () => {
    const r = await get('/hazem/lesson/999999999');
    assert.equal(r.status, 404);
    const html = await r.text();
    assert.ok(html.includes('الصفحة غير موجودة'));
  });

  it('صفحات السلاسل تعمل وتحمل حلقاتها', async () => {
    const seriesHtml = await (await get('/hazem')).text();
    const slugs = [...seriesHtml.matchAll(/href="\/hazem\/series\/([a-z0-9-]+)"/g)].map((m) => m[1]);
    assert.ok(slugs.length >= 6, 'عدد السلاسل ' + slugs.length);
    for (const slug of new Set(slugs)) {
      const r = await get('/hazem/series/' + slug);
      assert.equal(r.status, 200, slug);
      const html = await r.text();
      assert.ok(html.includes('class="card"'), 'حلقات السلسلة ' + slug);
      assert.ok(html.includes('rel="canonical" href="https://site.example/hazem/series/' + slug + '"'));
    }
  });

  it('sitemap.xml يحوي كل الحلقات، وrobots.txt يسمح بالفهرسة', async () => {
    const sm = await get('/hazem/sitemap.xml');
    assert.equal(sm.status, 200);
    assert.match(sm.headers.get('Content-Type'), /xml/);
    const xml = await sm.text();
    for (const video of data.videos) assert.ok(xml.includes('<loc>https://site.example/hazem/lesson/' + video.id + '</loc>'), 'sitemap ' + video.id);
    assert.ok(xml.includes('<loc>https://site.example/hazem/</loc>'));
    assert.ok(xml.includes('<loc>https://site.example/hazem/about</loc>'));
    const robots = await get('/hazem/robots.txt');
    const text = await robots.text();
    assert.ok(text.includes('Allow: /'));
    assert.ok(text.includes('Sitemap: https://site.example/hazem/sitemap.xml'));
  });

  it('عن الشيخ: مكان النبذة جاهز ويتحول لنص حقيقي عند إضافته', async () => {
    const html = await (await get('/hazem/about')).text();
    assert.ok(html.includes('مكان مخصص'));
    assert.ok(html.includes('"@type":"ProfilePage"'));
    assert.ok(html.includes('https://www.youtube.com/@drhazemtaha79'), 'رابط القناة');
    const filled = envWith({ config: { ...site, bio: { intro: ['نص تجريبي'], teachers: [], works: [], activities: [] } } });
    const filledHtml = await (await get('/hazem/about', filled)).text();
    assert.ok(filledHtml.includes('نص تجريبي'), 'النص يظهر عند إضافته');
    const home = await (await get('/hazem', filled)).text();
    assert.ok(home.includes('نص تجريبي'), 'النص يظهر في الغلاف أيضًا');
  });

  it('الدومين المخصص: نفس الصفحات من الجذر بلا تغيير في الكود', async () => {
    assert.equal(hazemBase('example.com', {}), '/hazem');
    assert.equal(hazemBase('hazem.example', { HAZEM_HOSTS: 'hazem.example' }), '');
    const env = envWith({ hosts: 'hazem.example' });
    const home = await get('/', env, 'hazem.example');
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.ok(html.includes('rel="canonical" href="https://hazem.example/"'), 'canonical على الجذر');
    assert.ok(html.includes('href="/lesson/' + sample.id + '"'), 'روابط الحلقات على الجذر');
    assert.ok(html.includes('name="robots" content="index,follow'), 'الدومين المخصص مفهرس');
    assert.match(home.headers.get('X-Robots-Tag'), /index/);
    const lesson = await get('/lesson/' + sample.id, env, 'hazem.example');
    assert.equal(lesson.status, 200);
    const sitemap = await (await get('/sitemap.xml', env, 'hazem.example')).text();
    assert.ok(sitemap.includes('<loc>https://hazem.example/lesson/' + sample.id + '</loc>'));
    const robots = await (await get('/robots.txt', env, 'hazem.example')).text();
    assert.ok(robots.includes('Sitemap: https://hazem.example/sitemap.xml'));
    // مضيف المنصة يبقى كما هو: / يذهب إلى الموقع الأساسي وليس للأرشيف.
    const platform = await get('/', envWith(), 'site.example');
    assert.notEqual(platform.status, 200);
  });

  it('الرابط القديم /demo/hazem يُحوَّل دائمًا إلى /hazem', async () => {
    const r = await get('/demo/hazem');
    assert.equal(r.status, 301);
    assert.match(r.headers.get('Location'), /\/hazem\/?$/);
    const lesson = await get('/demo/hazem/lesson/' + sample.id);
    assert.equal(lesson.status, 301);
    assert.match(lesson.headers.get('Location'), new RegExp('/hazem/lesson/' + sample.id + '$'));
  });

  it('ملفات الأصول تُخدم من مجلد الأرشيف (تنسيقات وصورة)', async () => {
    const css = await get('/hazem/styles.css');
    assert.equal(css.status, 200);
    assert.match(await css.text(), /--navy:#00296B/);
    const portrait = await get('/hazem/portrait.jpg');
    assert.equal(portrait.status, 200);
    assert.ok((await portrait.arrayBuffer()).byteLength > 10000);
  });
});
