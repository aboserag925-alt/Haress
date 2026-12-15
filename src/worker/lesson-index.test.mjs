import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  LESSON_INDEX_PATH,
  LESSON_INDEX_PAGE_SIZE,
  hasPlayableMedia,
  indexableLessonEntries,
  lessonIndexPageCount,
  lessonIndexPageUrl,
  lessonIndexSitemapEntries,
  renderLessonIndexPage,
  lessonIndexRoute
} from './lesson-index.js';
import { injectLessonIndexNav, lessonIndexNavHtml, injectLessonHead } from './lesson-page.js';

const lesson = (slug, extra) => Object.assign({
  id: 'youtube:' + slug,
  youtubeId: slug,
  title: 'درس ' + slug,
  section: 'الحديث',
  date: '2026-12-01'
}, extra || {});

describe('فهرس الدروس: القاعدة المشتركة مع خريطة الموقع', () => {
  test('درس بلا وسائط لا يدخل الفهرس', () => {
    assert.equal(hasPlayableMedia({ id: 'x', title: 'بلا وسائط' }), false);
    assert.equal(hasPlayableMedia({ audioUrl: 'https://archive.org/x.mp3' }), true);
    assert.equal(hasPlayableMedia({ youtubeId: 'WTSeLwu3qI8' }), true);
    assert.equal(hasPlayableMedia(null), false);
  });

  test('التكرار يُستبعد، والترتيب أبجدي بالعنوان', () => {
    const entries = indexableLessonEntries([
      lesson('b', { title: 'ب' }),
      lesson('a', { title: 'أ' }),
      lesson('b', { title: 'ب' }),
      { id: 'lecture-1', title: 'محاضرة بلا وسائط' }
    ]);
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.map((entry) => entry.slug), ['youtube-a', 'youtube-b']);
  });

  test('كل عنوان في الفهرس رابط <a> حقيقي إلى صفحة الدرس', () => {
    const entries = indexableLessonEntries([lesson('WTSeLwu3qI8', { title: 'مجلس البخاري' })]);
    const html = renderLessonIndexPage({ page: 1, totalPages: 1, total: 1, entries });
    assert.match(html, /<a href="\/v3\/lesson\/youtube-WTSeLwu3qI8">مجلس البخاري<\/a>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/horrass96\.com\/v3\/lessons">/);
    assert.match(html, /<meta name="robots" content="index,follow">/);
    assert.match(html, /lang="ar" dir="rtl"/);
  });

  test('الصفحات مرقّمة: canonical وprev/next وروابط الأرقام', () => {
    const html = renderLessonIndexPage({ page: 2, totalPages: 3, total: 250, entries: [] });
    assert.match(html, /<link rel="canonical" href="https:\/\/horrass96\.com\/v3\/lessons\/page\/2">/);
    assert.match(html, /<link rel="prev" href="https:\/\/horrass96\.com\/v3\/lessons">/);
    assert.match(html, /<link rel="next" href="https:\/\/horrass96\.com\/v3\/lessons\/page\/3">/);
    assert.match(html, /<a href="\/v3\/lessons\/page\/3"[^>]*>3<\/a>/);
    assert.match(html, /aria-current="page">2</);
  });

  test('حساب الصفحات وروابط الخريطة', () => {
    assert.equal(lessonIndexPageCount(0), 1);
    assert.equal(lessonIndexPageCount(LESSON_INDEX_PAGE_SIZE), 1);
    assert.equal(lessonIndexPageCount(LESSON_INDEX_PAGE_SIZE + 1), 2);
    assert.equal(lessonIndexPageUrl(1), 'https://horrass96.com/v3/lessons');
    assert.equal(lessonIndexPageUrl(4), 'https://horrass96.com/v3/lessons/page/4');
    assert.deepEqual(lessonIndexSitemapEntries(250), [
      ['/v3/lessons', 'weekly', '0.8'],
      ['/v3/lessons/page/2', 'weekly', '0.4'],
      ['/v3/lessons/page/3', 'weekly', '0.4']
    ]);
  });

  test('مسار الفهرس يقبل الصفحات ويرفض غيرها', () => {
    assert.ok(LESSON_INDEX_PATH.test('/v3/lessons'));
    assert.ok(LESSON_INDEX_PATH.test('/v3/lessons/'));
    assert.ok(LESSON_INDEX_PATH.test('/v3/lessons/page/7'));
    assert.equal(LESSON_INDEX_PATH.test('/v3/lessons/x'), false);
    assert.equal(LESSON_INDEX_PATH.test('/v3/lesson/majlis-008'), false);
  });
});

describe('مسار /v3/lessons', () => {
  const options = { loadLessons: async () => [lesson('b'), lesson('a')] };

  test('الصفحة الأولى 200 وفيها روابط الدروس', async () => {
    const response = await lessonIndexRoute(new Request('https://horrass96.com/v3/lessons'), {}, globalThis.fetch, options);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.ok(html.includes('href="/v3/lesson/youtube-a"'));
    assert.ok(html.includes('href="/v3/lesson/youtube-b"'));
  });

  test('صفحة بعد الأخيرة 404، والمسار الآخر لا يُلمس', async () => {
    const missing = await lessonIndexRoute(new Request('https://horrass96.com/v3/lessons/page/9'), {}, globalThis.fetch, options);
    assert.equal(missing.status, 404);
    assert.equal(await lessonIndexRoute(new Request('https://horrass96.com/v3/library'), {}, globalThis.fetch, options), null);
    const post = await lessonIndexRoute(new Request('https://horrass96.com/v3/lessons', { method: 'POST', body: '{}' }), {}, globalThis.fetch, options);
    assert.equal(post.status, 405);
  });

  test('انقطاع المصدر لا يُسقط الصفحة', async () => {
    const response = await lessonIndexRoute(new Request('https://horrass96.com/v3/lessons'), {}, globalThis.fetch, {
      loadLessons: async () => { throw new Error('down'); }
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /فهرس الدروس/);
  });
});

describe('رابط الفهرس في صفحة الدرس وفي عروض /v3', () => {
  test('يُضاف مرة واحدة قبل نهاية الجسم', () => {
    const html = '<html><body><main>درس</main></body></html>';
    const once = injectLessonIndexNav(html);
    assert.ok(once.includes('href="/v3/lessons"'));
    assert.equal(injectLessonIndexNav(once), once);
    assert.ok(once.indexOf('lesson-index-nav') < once.indexOf('</body>'));
  });

  test('الرابط نصّه عربي واضح', () => {
    assert.match(lessonIndexNavHtml(), /فهرس كل الدروس/);
  });

  test('الدرس بلا وسائط يُعلَّم noindex,follow', () => {
    const page = '<html><head><title>درس</title></head><body></body></html>';
    const meta = { slug: '6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', title: 'شرح صحيح الإمام مسلم', kind: 'document' };
    const html = injectLessonHead(page, meta, { noindex: true });
    assert.match(html, /<meta name="robots" content="noindex,follow">/);
    assert.match(html, /<link rel="canonical" href="https:\/\/horrass96\.com\/v3\/lesson\/6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44">/);
    const indexed = injectLessonHead(page, Object.assign({}, meta, { audioUrl: 'https://archive.org/x.mp3' }), { noindex: false });
    assert.doesNotMatch(indexed, /noindex/);
  });
});
