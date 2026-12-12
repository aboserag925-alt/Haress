'use strict';

/**
 * رأس الصفحة وجسمها لعروض /v3 التي تُقدَّم بالصفحة نفسها (/v3/).
 *
 * /v3/library و/v3/lectures و/v3/sections و/v3/greats و/v3/account كلها تُرسل ملف /v3/ نفسه،
 * فكان عنوانها ووصفها ورابطها القانوني هي عنوان الصفحة الرئيسية، وجسمها نص الرئيسية: صفحة
 * المكتبة وصفحة الحساب كانتا نسخة من الرئيسية كما يراها الزاحف. هنا يُكتب لكل عرض رأسه
 * وجسمه قبل الإرسال، على طريقة صفحة الدرس (src/worker/lesson-page.js).
 *
 * الرأس يُستبدل لا يُمدّ، فلا يرى الزاحف عنوانين. وكتل الرئيسية (واجهة المجلس وأقسامه ولوحة
 * اليوم) تُحذف من هذه الصفحات، لأنها ليست محتواها.
 *
 * العنوان القانوني والصورة دائمًا على horrass96.com، لا على نطاق العامل.
 */

import {
  SITE_ORIGIN,
  SITE_NAME,
  LESSON_INDEX_STYLES,
  injectLessonIndexNav,
  loadArchiveLessons,
  lessonLinksHtml
} from './lesson-page.js';
import { escapeHtml, stripHomeBlocks, findElement, patchOpenTag, unhideTag } from './v3-page-shell.js';

const DEFAULT_IMAGE = SITE_ORIGIN + '/v3/hero-featured.jpg';

/* العناوين من أسماء العروض نفسها في app/v3/routes.js، فلا يظهر عنوانان لصفحة واحدة.
   scene هو قسم الصفحة الذي يفتحه app/v3/routes.js لهذا المسار، وهو الذي يُفتح هنا على
   السيرفر أيضًا، فيرى الزائر والزاحف نفس الصفحة قبل تشغيل جافاسكربت. */
export const V3_VIEWS = [
  {
    path: '/v3/library',
    title: 'المكتبة',
    description: 'المكتبة: كتب الحديث والتفسير والأصول، وتسجيلات صوتية ومرئية من مجالس استراحة أهل الأثر.',
    scene: 'media',
    lead: 'كتب الحديث والتفسير والأصول، وتسجيلات صوتية ومرئية من مجالس استراحة أهل الأثر، ولكل درس صفحته.',
    list: true
  },
  {
    path: '/v3/lectures',
    title: 'التسجيلات الصوتية',
    description: 'التسجيلات الصوتية لمجالس ودورات استراحة أهل الأثر، تُشغَّل داخل الموقع مباشرة.',
    scene: 'tgaudio',
    lead: 'تسجيلات مجالس ودورات استراحة أهل الأثر، تُشغَّل داخل الموقع مباشرة من ملفاتنا.',
    list: true
  },
  {
    path: '/v3/sections',
    title: 'الأقسام',
    description: 'أقسام استراحة أهل الأثر: العقيدة، والتفسير وعلوم القرآن، والحديث وعلومه، وأصول الفقه، والسير والتراجم، والمواعظ.',
    scene: 'archive',
    lead: 'أقسام المجلس العلمية: العقيدة، والتفسير وعلوم القرآن، والحديث وعلومه، وأصول الفقه، والسير والتراجم، والمواعظ.',
    list: false
  },
  {
    path: '/v3/greats',
    title: 'عظماء الإسلام',
    description: 'سلسلة عظماء الإسلام: محاضرات مرئية عن أعلام الأمة، من قناة الشيخ على يوتيوب.',
    scene: 'greats',
    lead: 'سلسلة عظماء الإسلام: حلقات مرئية عن أعلام الأمة من قناة الشيخ على يوتيوب.',
    list: false
  },
  {
    path: '/v3/questions/answered',
    title: 'الأسئلة المجابة',
    description: 'الأسئلة التي أجاب عنها الفريق ونشرها: عبادات ومعاملات وعقيدة وأسرة، بلا أي بيانات عن السائل.',
    scene: 'answered',
    lead: 'الأسئلة التي أجاب عنها الفريق ونشرها، مصنفة على أربعة أبواب. تُنشر بإذن الفريق وبلا أي بيانات عن السائل.',
    list: false
  },
  {
    path: '/v3/account',
    title: 'حسابي',
    description: 'حساب المجلس: تسجيل الدخول أو إنشاء حساب مجاني لمزامنة مواقيت الصلاة والأذكار بين أجهزتك.',
    scene: 'account',
    lead: 'حساب مجاني للطلاب والزوار: يزامن طريقة حساب المواقيت ومذهب العصر بين أجهزتك. تسجيل الدخول يحتاج تشغيل جافاسكربت في المتصفح.',
    list: false
  }
];

/* يقبل المسار بشرطة أخيرة أو بدونها، ويرفض أي مسار آخر. */
export function viewFor(pathname) {
  const clean = String(pathname || '').replace(/\/+$/, '') || '/';
  for (const view of V3_VIEWS) {
    if (view.path === clean) return view;
  }
  return null;
}

export function viewMetaFor(pathname) {
  const view = viewFor(pathname);
  if (!view) return null;
  return {
    path: view.path,
    title: view.title + ' | ' + SITE_NAME,
    description: view.description,
    url: SITE_ORIGIN + view.path
  };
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

/*
 * جسم العرض: كتل الرئيسية تُحذف، قسم الصفحة يُفتح، وعنوان القسم يصبح H1 الصفحة.
 * عنوان قسم الدرس المخفي (H1 "درس") يُحوَّل إلى فقرة، فلا تحمل صفحة المكتبة عنوانين رئيسيين.
 * روابط الدروس تُكتب في noscript: الزاحف ومن أطفأ جافاسكربت يجدها، والزائر لا يراها فوق مكتبته.
 * حين لا يكون في القالب القسم المطلوب لا يُلمس شيء سوى حذف كتل الرئيسية.
 */
export function viewBodyHtml(html, meta, options) {
  const view = viewFor(meta && meta.path);
  if (!view) return String(html || '');
  let out = stripHomeBlocks(String(html || ''));
  const scene = new RegExp('<(section)\\b[^>]*\\bid="' + view.scene + '"[^>]*>', 'i');
  out = patchOpenTag(out, scene, unhideTag);
  const element = findElement(out, scene);
  if (!element) return out;
  const lessons = Array.isArray(options && options.lessons) ? options.lessons : [];
  const links = view.list ? '<noscript>' + lessonLinksHtml(lessons.slice(0, 60), 'روابط الدروس') + '</noscript>' : '';
  const inner = out.slice(element.innerStart, element.innerEnd)
    .replace(/<h2(\b[^>]*)>([\s\S]*?)<\/h2>/i, '<h1$1>$2</h1>');
  const rebuilt = out.slice(0, element.innerStart) + links + inner + out.slice(element.innerEnd);
  /* عنوان قسم الدرس المخفي يبقى فقرة: صفحة واحدة، عنوان رئيسي واحد. */
  return rebuilt.replace(/<h1(\b[^>]*\bid="lessonTitle"[^>]*)>[\s\S]*?<\/h1>/i, '<p$1></p>');
}

/* GET /v3/library (وما معها): الصفحة نفسها برأسها وجسمها. */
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
  const view = viewFor(meta.path);
  let lessons = [];
  if (view && view.list) {
    const archive = await loadArchiveLessons(env, url.origin);
    lessons = archive.lessons;
  }
  /* رابط فهرس الدروس: كل عرض من عروض /v3 يقود الزاحف إلى فهرس كل صفحة درس. */
  const html = injectLessonIndexNav(viewBodyHtml(injectViewHead(await asset.text(), meta), meta, { lessons }));
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=60',
    Vary: 'Accept, Authorization, Cookie'
  };
  for (const [name, value] of Object.entries((options && options.securityHeaders) || {})) headers[name] = value;
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}
