'use strict';

/**
 * رأس الصفحة لعروض /v3 التي تُقدَّم بالصفحة نفسها (/v3/).
 *
 * /v3/library و/v3/lectures و/v3/sections و/v3/greats كلها تُرسل ملف /v3/ نفسه، فكان عنوانها
 * ووصفها ورابطها القانوني هي عنوان الصفحة الرئيسية. هنا يُكتب لكل عرض عنوانه ووصفه ورابطه
 * القانوني في الرأس قبل الإرسال، على طريقة صفحة الدرس (src/worker/lesson-page.js): الرأس
 * يُستبدل لا يُمدّ، حتى لا يرى الزاحف عنوانين.
 *
 * العنوان القانوني والصورة دائمًا على horrass96.com، لا على نطاق العامل.
 */

import { SITE_ORIGIN, SITE_NAME, LESSON_INDEX_STYLES, injectLessonIndexNav } from './lesson-page.js';

const DEFAULT_IMAGE = SITE_ORIGIN + '/v3/hero-featured.jpg';

/* العناوين من أسماء العروض نفسها في app/v3/routes.js، فلا يظهر عنوانان لصفحة واحدة. */
export const V3_VIEWS = [
  {
    path: '/v3/library',
    title: 'المكتبة',
    description: 'المكتبة: كتب الحديث والتفسير والأصول، وتسجيلات صوتية ومرئية من مجالس استراحة أهل الأثر.'
  },
  {
    path: '/v3/lectures',
    title: 'التسجيلات الصوتية',
    description: 'التسجيلات الصوتية لمجالس ودورات استراحة أهل الأثر، تُشغَّل داخل الموقع مباشرة.'
  },
  {
    path: '/v3/sections',
    title: 'الأقسام',
    description: 'أقسام استراحة أهل الأثر: العقيدة، والتفسير وعلوم القرآن، والحديث وعلومه، وأصول الفقه، والسير والتراجم، والمواعظ.'
  },
  {
    path: '/v3/greats',
    title: 'عظماء الإسلام',
    description: 'سلسلة عظماء الإسلام: محاضرات مرئية عن أعلام الأمة، من قناة الشيخ على يوتيوب.'
  }
];

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* يقبل المسار بشرطة أخيرة أو بدونها، ويرفض أي مسار آخر. */
export function viewMetaFor(pathname) {
  const clean = String(pathname || '').replace(/\/+$/, '') || '/';
  for (const view of V3_VIEWS) {
    if (view.path === clean) {
      return {
        path: view.path,
        title: view.title + ' | ' + SITE_NAME,
        description: view.description,
        url: SITE_ORIGIN + view.path
      };
    }
  }
  return null;
}

export function viewHeadTags(meta) {
  if (!meta || !meta.path || !meta.title) return '';
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const url = escapeHtml(meta.url);
  return [
    '<title>' + title + '</title>',
    '<meta name="description" content="' + description + '">',
    '<link rel="canonical" href="' + url + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="' + escapeHtml(SITE_NAME) + '">',
    '<meta property="og:locale" content="ar_AR">',
    '<meta property="og:title" content="' + title + '">',
    '<meta property="og:description" content="' + description + '">',
    '<meta property="og:url" content="' + url + '">',
    '<meta property="og:image" content="' + escapeHtml(DEFAULT_IMAGE) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + title + '">',
    '<meta name="twitter:description" content="' + description + '">',
    '<meta name="twitter:image" content="' + escapeHtml(DEFAULT_IMAGE) + '">'
  ].join('\n');
}

/* رأس الصفحة يُستبدل: عنوان واحد، وصف واحد، canonical واحد. */
export function injectViewHead(html, meta) {
  const tags = viewHeadTags(meta);
  if (!tags) return String(html || '');
  const stripped = String(html || '')
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
  if (!/<\/head>/i.test(stripped)) return stripped;
  return stripped.replace(/<\/head>/i, tags + '\n' + LESSON_INDEX_STYLES + '\n</head>');
}

/* GET /v3/library (وما معها): الصفحة نفسها برأسها الخاص. */
export async function v3ViewHeadRoute(request, env, options) {
  const url = new URL(request.url);
  const meta = viewMetaFor(url.pathname);
  if (!meta) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(JSON.stringify({ error: 'طريقة الطلب غير مدعومة.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD', 'Cache-Control': 'no-store' }
    });
  }
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') return null;
  const asset = await env.ASSETS.fetch(new Request(new URL('/v3/', url.origin).href, { method: 'GET' }));
  if (!asset || !asset.ok) return asset || null;
  /* رابط فهرس الدروس: كل عرض من عروض /v3 يقود الزاحف إلى فهرس كل صفحة درس. */
  const body = injectLessonIndexNav(injectViewHead(await asset.text(), meta));
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=60',
    Vary: 'Accept, Authorization, Cookie'
  };
  for (const [name, value] of Object.entries((options && options.securityHeaders) || {})) headers[name] = value;
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
}
