'use strict';

/**
 * فهرس الدروس: صفحات HTML يخدمها العامل نفسه، فيها رابط <a> حقيقي لكل صفحة درس.
 *
 * قبل هذا الملف كانت كل صفحات الدروس تُعرف من خريطة الموقع وحدها: صفحة /v3/library
 * تبني قائمتها بجافاسكربت، فالملف الذي يصل الزاحف لا يحمل ولا رابطًا واحدًا إلى درس.
 * هنا يُبنى فهرس مقسّم صفحات (١٠٠ درس في الصفحة) وكل رابط فيه <a href> عادي، فتصبح
 * كل صفحة درس على بعد نقرة من صفحة مفهرسة.
 *
 * الفهرس وخريطة الموقع يستعملان نفس القاعدة (hasPlayableMedia + slugForItem)، فلا
 * تظهر صفحة في أحدهما وتغيب عن الآخر.
 */

import { SITE_ORIGIN, SITE_NAME, slugForItem } from './lesson-page.js';

export const LESSON_INDEX_PAGE_SIZE = 100;
export const LESSON_INDEX_PATH = /^\/v3\/lessons(?:\/page\/(\d+))?\/?$/;
export const LESSON_INDEX_ROOT = '/v3/lessons';

/* الدرس يدخل الفهرس وخريطة الموقع فقط إذا كانت له وسائط تُشغَّل فعلًا. */
export function hasPlayableMedia(item) {
  return Boolean(item && (item.youtubeId || item.audioUrl));
}

/*
 * قائمة واحدة للفهرس وخريطة الموقع: نفس الترتيب، نفس التكرار المستبعد، ونفس شرط الوسائط.
 * الترتيب أبجدي بالعنوان حتى لا تتبدّل الصفحات كلما أُضيف درس في المصدر.
 */
export function indexableLessonEntries(lessons) {
  const seen = Object.create(null);
  const entries = [];
  (Array.isArray(lessons) ? lessons : []).forEach(function (item) {
    if (!hasPlayableMedia(item)) return;
    const slug = slugForItem(item);
    if (!slug || seen[slug]) return;
    seen[slug] = true;
    entries.push({
      slug,
      title: String(item.title || '').trim() || slug,
      section: String(item.section || '').trim(),
      date: String(item.date || '').trim()
    });
  });
  entries.sort(function (a, b) {
    return a.title.localeCompare(b.title, 'ar');
  });
  return entries;
}

export function lessonIndexPageCount(total) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  return Math.max(1, Math.ceil(count / LESSON_INDEX_PAGE_SIZE));
}

/* صفحة ١ على /v3/lessons نفسها، وما بعدها /v3/lessons/page/N. */
export function lessonIndexPageUrl(page) {
  const number = Math.max(1, Math.floor(Number(page) || 1));
  return number === 1 ? SITE_ORIGIN + LESSON_INDEX_ROOT : SITE_ORIGIN + LESSON_INDEX_ROOT + '/page/' + number;
}

export function lessonIndexSitemapEntries(total) {
  const pages = lessonIndexPageCount(total);
  const entries = [];
  for (let page = 1; page <= pages; page += 1) {
    entries.push([page === 1 ? LESSON_INDEX_ROOT : LESSON_INDEX_ROOT + '/page/' + page, 'weekly', page === 1 ? '0.8' : '0.4']);
  }
  return entries;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function lessonHref(slug) {
  return '/v3/lesson/' + encodeURIComponent(slug);
}

function pageTitle(page, pages) {
  const base = 'فهرس الدروس';
  return (pages > 1 ? base + ' — صفحة ' + page + ' من ' + pages : base) + ' | ' + SITE_NAME;
}

/* روابط التنقل بين صفحات الفهرس: كلها <a> حقيقية حتى يزحف عليها محرك البحث. */
function pagerHtml(page, pages) {
  if (pages <= 1) return '';
  const parts = [];
  if (page > 1) {
    parts.push('<a class="pager-step" href="' + escapeHtml(lessonHref2(lessonIndexPageUrl(page - 1))) + '" rel="prev">الصفحة السابقة</a>');
  }
  const first = Math.max(1, page - 3);
  const last = Math.min(pages, page + 3);
  if (first > 1) parts.push('<a href="' + escapeHtml(lessonHref2(lessonIndexPageUrl(1))) + '">1</a>');
  if (first > 2) parts.push('<span class="pager-gap">…</span>');
  for (let n = first; n <= last; n += 1) {
    if (n === page) parts.push('<span class="pager-current" aria-current="page">' + n + '</span>');
    else parts.push('<a href="' + escapeHtml(lessonHref2(lessonIndexPageUrl(n))) + '">' + n + '</a>');
  }
  if (last < pages - 1) parts.push('<span class="pager-gap">…</span>');
  if (last < pages) parts.push('<a href="' + escapeHtml(lessonHref2(lessonIndexPageUrl(pages))) + '">' + pages + '</a>');
  if (page < pages) {
    parts.push('<a class="pager-step" href="' + escapeHtml(lessonHref2(lessonIndexPageUrl(page + 1))) + '" rel="next">الصفحة التالية</a>');
  }
  return '<nav class="pager" aria-label="صفحات الفهرس">' + parts.join(' ') + '</nav>';
}

/* الرابط داخلي دائمًا، فنحذف الأصل من عنوان الصفحة نفسه قبل وضعه في href. */
function lessonHref2(absoluteUrl) {
  const value = String(absoluteUrl || '');
  return value.indexOf(SITE_ORIGIN) === 0 ? value.slice(SITE_ORIGIN.length) : value;
}

export function renderLessonIndexPage(options) {
  const page = Math.max(1, Math.floor(Number(options && options.page) || 1));
  const pages = Math.max(1, Math.floor(Number(options && options.totalPages) || 1));
  const total = Math.max(0, Math.floor(Number(options && options.total) || 0));
  const entries = Array.isArray(options && options.entries) ? options.entries : [];
  const canonical = lessonIndexPageUrl(page);
  const head = [
    '<!DOCTYPE html>',
    '<html lang="ar" dir="rtl">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + escapeHtml(pageTitle(page, pages)) + '</title>',
    '<meta name="description" content="' + escapeHtml('فهرس دروس ومحاضرات استراحة أهل الأثر: ' + total + ' درسًا، مرتبة أبجديًا، صفحة ' + page + ' من ' + pages + '.') + '">',
    '<link rel="canonical" href="' + escapeHtml(canonical) + '">'
  ];
  if (page > 1) head.push('<link rel="prev" href="' + escapeHtml(lessonIndexPageUrl(page - 1)) + '">');
  if (page < pages) head.push('<link rel="next" href="' + escapeHtml(lessonIndexPageUrl(page + 1)) + '">');
  head.push(
    '<meta name="robots" content="index,follow">',
    '<link rel="stylesheet" href="/v3/lessons.css">',
    '</head>',
    '<body class="lessons-page">',
    '<header>',
    '<a class="brand" href="/v3/">' + escapeHtml(SITE_NAME) + '</a>',
    '<nav class="topnav" aria-label="أقسام الموقع"><a href="/v3/">الرئيسية</a><a href="/v3/library">المكتبة</a><a href="/v3/lectures">التسجيلات الصوتية</a><a href="/v3/sections">الأقسام</a></nav>',
    '</header>',
    '<main>',
    '<h1>فهرس الدروس</h1>',
    '<p class="count">' + escapeHtml(total + ' درسًا ومحاضرة — صفحة ' + page + ' من ' + pages) + '</p>'
  );
  const items = entries.map(function (entry) {
    const meta = [entry.section, entry.date].filter(Boolean).join(' · ');
    return '<li><a href="' + escapeHtml(lessonHref(entry.slug)) + '">' + escapeHtml(entry.title) + '</a>' +
      (meta ? '<span class="meta">' + escapeHtml(meta) + '</span>' : '') + '</li>';
  });
  head.push('<ol>' + items.join('') + '</ol>');
  head.push(pagerHtml(page, pages));
  head.push(
    '</main>',
    '<footer><p>كل درس له صفحته على ' + escapeHtml(SITE_ORIGIN) + ' — <a href="/v3/library">المكتبة</a> · <a href="/v3/">الرئيسية</a></p></footer>',
    '</body>',
    '</html>'
  );
  return head.join('\n');
}

/*
 * GET /v3/lessons و/v3/lessons/page/N: صفحة الفهرس كاملة من العامل، بلا جافاسكربت.
 * options.loadLessons ترجع قائمة الدروس الموحّدة (نفس ما تبني منه خريطة الموقع).
 */
export async function lessonIndexRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  const match = LESSON_INDEX_PATH.exec(url.pathname);
  if (!match) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(JSON.stringify({ error: 'طريقة الطلب غير مدعومة.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD', 'Cache-Control': 'no-store' }
    });
  }
  const requested = match[1] ? Number(match[1]) : 1;
  if (!Number.isFinite(requested) || requested < 1) return null;
  let lessons = [];
  try {
    lessons = await (options && options.loadLessons ? options.loadLessons() : []);
  } catch { lessons = []; }
  const entries = indexableLessonEntries(lessons);
  const pages = lessonIndexPageCount(entries.length);
  if (requested > pages) {
    return new Response(renderNotFound(), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' }
    });
  }
  const start = (requested - 1) * LESSON_INDEX_PAGE_SIZE;
  const html = renderLessonIndexPage({
    page: requested,
    totalPages: pages,
    total: entries.length,
    entries: entries.slice(start, start + LESSON_INDEX_PAGE_SIZE)
  });
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    Vary: 'Accept, Authorization, Cookie'
  };
  for (const [name, value] of Object.entries((options && options.securityHeaders) || {})) headers[name] = value;
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}

function renderNotFound() {
  return '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
    '<link rel="stylesheet" href="/v3/lessons.css"><meta name="robots" content="noindex,follow"><title>الصفحة غير موجودة | ' + escapeHtml(SITE_NAME) + '</title></head>' +
    '<body class="lessons-index">' +
    '<h1>لا توجد صفحة بهذا الرقم</h1><p><a href="' + escapeHtml(LESSON_INDEX_ROOT) + '">فهرس الدروس</a></p>' +
    '</body></html>';
}
