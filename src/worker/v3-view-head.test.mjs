import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { V3_VIEWS, viewMetaFor, viewHeadTags, injectViewHead, v3ViewHeadRoute } from './v3-view-head.js';

const HOME_TITLE = 'استراحة أهل الأثر | مجلس العلم والذكر';
const PAGE = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
  '<meta name="description" content="استراحة أهل الأثر — مجلس للعلم والذكر">' +
  '<meta property="og:type" content="website"><meta property="og:locale" content="ar_AR">' +
  '<meta property="og:title" content="' + HOME_TITLE + '">' +
  '<meta property="og:description" content="استراحة أهل الأثر — مجلس للعلم والذكر">' +
  '<meta property="og:url" content="https://horrass96.com/v3/">' +
  '<link rel="canonical" href="https://horrass96.com/v3/">' +
  '<meta name="twitter:card" content="summary_large_image">' +
  '<title>' + HOME_TITLE + '</title></head><body>الصفحة</body></html>';

function assets() {
  return {
    async fetch(request) {
      if (new URL(request.url).pathname === '/v3/') {
        return new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response('not found', { status: 404 });
    }
  };
}

describe('per-view head for the /v3 views that share the homepage document', () => {
  it('gives /v3/library, /v3/lectures, /v3/sections and /v3/greats their own title, description and canonical', () => {
    assert.deepEqual(V3_VIEWS.map((view) => view.path), ['/v3/library', '/v3/lectures', '/v3/sections', '/v3/greats']);
    for (const view of V3_VIEWS) {
      const meta = viewMetaFor(view.path);
      assert.ok(meta, view.path);
      assert.equal(meta.title, view.title + ' | استراحة أهل الأثر');
      assert.equal(meta.url, 'https://horrass96.com' + view.path);
      assert.ok(meta.description.length > 40, view.path + ' needs a real description');
      assert.notEqual(meta.description, 'استراحة أهل الأثر — مجلس للعلم والذكر');
      assert.deepEqual(viewMetaFor(view.path + '/'), meta, 'a trailing slash is the same page');
    }
  });

  it('leaves every other path alone, including the homepage', () => {
    for (const path of ['/', '/v3/', '/v3/members', '/v3/lesson/youtube-f9lM2RUnFM0', '/admin.html', '']) {
      assert.equal(viewMetaFor(path), null, path);
    }
  });

  it('replaces the head instead of adding a second one', () => {
    const html = injectViewHead(PAGE, viewMetaFor('/v3/lectures'));
    assert.equal((html.match(/<title>/g) || []).length, 1);
    assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
    assert.equal((html.match(/property="og:title"/g) || []).length, 1);
    assert.equal((html.match(/name="twitter:title"/g) || []).length, 1);
    assert.ok(html.includes('<title>التسجيلات الصوتية | استراحة أهل الأثر</title>'));
    assert.ok(html.includes('<link rel="canonical" href="https://horrass96.com/v3/lectures">'));
    assert.ok(!html.includes(HOME_TITLE), 'the homepage title must not survive');
    assert.ok(!html.includes('href="https://horrass96.com/v3/"'), 'the homepage canonical must not survive');
    assert.ok(html.includes('<body>الصفحة</body>'), 'the page body is untouched');
  });

  it('never points a crawler at the Worker domain', () => {
    const tags = viewHeadTags(viewMetaFor('/v3/greats'));
    assert.ok(tags.length > 0);
    assert.doesNotMatch(tags, /workers\.dev/);
    assert.match(tags, /rel="canonical" href="https:\/\/horrass96\.com\/v3\/greats"/);
    assert.match(tags, /property="og:image" content="https:\/\/horrass96\.com\/v3\/hero-featured\.jpg"/);
  });

  it('escapes what it writes into the head', () => {
    const tags = viewHeadTags({ path: '/v3/library', title: 'a"b<c>', description: 'd&e', url: 'https://horrass96.com/v3/library' });
    assert.match(tags, /a&quot;b&lt;c&gt;/);
    assert.match(tags, /d&amp;e/);
  });
});

describe('the route that serves those views', () => {
  it('serves the page with the view head and the security headers', async () => {
    const request = new Request('https://horrass96.com/v3/library', { headers: { Accept: 'text/html' } });
    const response = await v3ViewHeadRoute(request, { ASSETS: assets() }, { securityHeaders: { 'X-Content-Type-Options': 'nosniff' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    const body = await response.text();
    assert.ok(body.includes('<title>المكتبة | استراحة أهل الأثر</title>'));
    assert.ok(body.includes('<link rel="canonical" href="https://horrass96.com/v3/library">'));
  });

  it('answers HEAD without a body and refuses other methods', async () => {
    const head = await v3ViewHeadRoute(new Request('https://horrass96.com/v3/sections', { method: 'HEAD' }), { ASSETS: assets() }, {});
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    const post = await v3ViewHeadRoute(new Request('https://horrass96.com/v3/sections', { method: 'POST' }), { ASSETS: assets() }, {});
    assert.equal(post.status, 405);
  });

  it('steps aside for any other path and when there are no assets', async () => {
    assert.equal(await v3ViewHeadRoute(new Request('https://horrass96.com/v3/members'), { ASSETS: assets() }, {}), null);
    assert.equal(await v3ViewHeadRoute(new Request('https://horrass96.com/v3/library'), {}, {}), null);
  });
});
