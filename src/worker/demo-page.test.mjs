import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleRequest } from './index.js';

const dataPath = new URL('../../app/demo/hazem-videos.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const sample = data.videos[0];

const seen = [];
function envWith(payload = data) {
  return {
    ASSETS: {
      async fetch(req) {
        const path = new URL(req.url).pathname;
        seen.push(path);
        if (path === '/demo/hazem-videos.json') {
          return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('page', { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
    }
  };
}
const noFetch = async () => { throw new Error('unexpected network call'); };

describe('صفحة العرض التجريبي /demo/hazem', () => {
  it('البيانات محفوظة كاملة: 381 حلقة وكل حقولها', () => {
    assert.equal(data.count, data.videos.length);
    assert.equal(data.videos.length, 381);
    for (const video of data.videos) {
      assert.ok(Number.isInteger(video.id) && video.id > 0, 'id: ' + video.id);
      assert.ok(typeof video.t === 'string' && video.t.trim().length > 5, 'title: ' + video.id);
      assert.match(video.img, /^https:\/\/daliel\.net\//);
      assert.match(video.d, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(video.yt || /^https:\/\//.test(video.src), 'source: ' + video.id);
    }
    const ids = new Set(data.videos.map((video) => video.id));
    assert.equal(ids.size, data.videos.length, 'لا معرفات مكررة');
  });

  it('GET /demo/hazem يمر إلى الأصول كما هو (Assets يخدم hazem.html)', async () => {
    seen.length = 0;
    const r = await handleRequest(new Request('https://site.example/demo/hazem'), envWith(), noFetch);
    assert.equal(r.status, 200);
    assert.deepEqual(seen, ['/demo/hazem']);
  });

  it('ملف الصفحة ومسارات أخرى لا تُعاد كتابتها، وطرق غير GET لا تصل إلى الأصول', async () => {
    seen.length = 0;
    await handleRequest(new Request('https://site.example/demo/hazem.html'), envWith(), noFetch);
    await handleRequest(new Request('https://site.example/demo/other'), envWith(), noFetch);
    assert.deepEqual(seen, ['/demo/hazem.html', '/demo/other']);
    seen.length = 0;
    const post = await handleRequest(new Request('https://site.example/demo/hazem/lesson/' + sample.id, { method: 'POST', body: 'x' }), envWith(), noFetch);
    assert.equal(await post.text(), 'page', 'POST لا يُخدم كصفحة حلقة');
  });

  it('صفحة الحلقة تحمل بطاقة مشاركة حقيقية', async () => {
    const r = await handleRequest(new Request('https://site.example/demo/hazem/lesson/' + sample.id), envWith(), noFetch);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('Content-Type'), /text\/html/);
    assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
    const html = await r.text();
    assert.ok(html.includes('property="og:title" content="'), 'og:title');
    assert.ok(html.includes('property="og:image" content="' + sample.img), 'og:image');
    assert.ok(html.includes('property="og:url" content="https://site.example/demo/hazem/lesson/' + sample.id), 'og:url');
    assert.ok(html.includes('youtube-nocookie.com/embed/' + sample.yt), 'embed');
    assert.match(html, /noindex/);
    assert.ok(html.includes(sample.t.slice(0, 20)), 'العنوان ظاهر');
    const months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    const [year, month, day] = sample.d.split('-');
    assert.ok(html.includes(Number(day) + ' ' + months[Number(month) - 1] + ' ' + year), 'تاريخ عربي مقروء');
  });

  it('HEAD بلا جسم، وطلب حلقة غير موجودة 404 غير مفهرسة', async () => {
    const head = await handleRequest(new Request('https://site.example/demo/hazem/lesson/' + sample.id, { method: 'HEAD' }), envWith(), noFetch);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    const missing = await handleRequest(new Request('https://site.example/demo/hazem/lesson/999999999'), envWith(), noFetch);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('X-Robots-Tag'), /noindex/);
  });

  it('عناوين الحلقات تُهرَّب في الصفحة', async () => {
    const payload = { videos: [{ id: 1, t: '<script>alert(1)</script> حلقة', yt: 'abcdefghijk', src: '', img: 'https://daliel.net/x.jpg', th: '', d: '2024-01-09' }] };
    const r = await handleRequest(new Request('https://site.example/demo/hazem/lesson/1'), envWith(payload), noFetch);
    const html = await r.text();
    assert.ok(!html.includes('<script>alert(1)</script>'), 'لم يُهرَّب العنوان');
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  });

  it('الصفحة الرئيسية للتجربة تحمل noindex ومسار البحث', () => {
    const page = fs.readFileSync(new URL('../../app/demo/hazem.html', import.meta.url), 'utf8');
    assert.match(page, /name="robots" content="noindex/);
    assert.ok(page.includes("fetch('/demo/hazem-videos.json'"));
    assert.ok(page.includes("var LESSON_BASE = '/demo/hazem/lesson/'"));
    assert.ok(!/data-v3-target/.test(page), 'لا تظهر في قوائم الموقع');
  });

  it('الثيم الفاتح بهوية دليل: ألوان دليل، نص داكن، وبلا صورة أي شيخ آخر', async () => {
    const page = fs.readFileSync(new URL('../../app/demo/hazem.html', import.meta.url), 'utf8');
    assert.ok(page.includes('--paper:#F7F8FA'), 'خلفية دليل الفاتحة');
    assert.ok(page.includes('--navy:#00296B'), 'كحلي دليل');
    assert.ok(page.includes('--gold:#FDC500'), 'ذهبي دليل');
    assert.ok(!page.includes('hero-featured.jpg'), 'لا صورة ترويسة من هوية حارس');
    assert.ok(!page.includes('/icons/icon-192.png'), 'لا شعار حارس في الترويسة');
    assert.ok(page.includes('src="/demo/hazem-portrait.jpg"'), 'خانة صورة د/ حازم');
    assert.ok(page.includes('class="mono"'), 'بديل الأحرف الأولى لو الصورة غائبة');
    const portrait = new URL('../../app/demo/hazem-portrait.jpg', import.meta.url);
    assert.ok(fs.existsSync(portrait), 'صورة د/ حازم محفوظة داخل الصفحة');
    assert.ok(fs.statSync(portrait).size < 300 * 1024, 'حجم الصورة مناسب');
    const r = await handleRequest(new Request('https://site.example/demo/hazem/lesson/' + sample.id), envWith(), noFetch);
    const html = await r.text();
    assert.ok(html.includes('--navy:#00296B'), 'صفحة الحلقة بنفس الهوية');
    assert.ok(!html.includes('#08251A'), 'لا بقايا من الثيم الداكن');
  });

  it('robots.txt يمنع /demo/', () => {
    const robots = fs.readFileSync(new URL('../../app/robots.txt', import.meta.url), 'utf8');
    assert.match(robots, /Disallow: \/demo\//);
  });
});
