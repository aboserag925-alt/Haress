'use strict';

/**
 * واجهة الدروس العامة.
 *
 *   GET /api/lesson/<slug>          درس واحد: العنوان، الوصف، المدة، التصنيف، الشيخ،
 *                                   الصورة، رابط الوسائط، وروابط الدروس ذات الصلة.
 *                                   ومعها كائن share الذي تكفيه بطاقة المشاركة.
 *   GET /api/lessons/search?q=…     بحث في كل الدروس، وكل نتيجة تحمل رابط صفحتها.
 *   GET /sitemap.xml                خريطة الموقع: الصفحات الثابتة وكل صفحة درس.
 *
 * كل ما يُعاد هنا مقروء من المنشور فعلًا: الأرشيف العام، المكتبة في Supabase، المحاضرات
 * المنشورة، وفيديوهات القناة. لا يُنشأ عنوان ولا مدة ولا رابط من التخمين.
 */

import {
  loadArchiveLessons,
  resolveLesson,
  slugForItem,
  SITE_ORIGIN,
  SITE_NAME
} from './lesson-page.js';
import { publicLibraryCatalog } from './public-api.js';

const LESSON_API_PATH = /^\/api\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\/?$/;
const SEARCH_PATH = '/api/lessons/search';
const SEARCH_LIMIT_DEFAULT = 10;
const SEARCH_LIMIT_MAX = 25;
const HERO_IMAGE = SITE_ORIGIN + '/v3/hero-featured.jpg';

const SITE_PAGES = [
  ['/v3/', 'daily', '1.0'],
  ['/v3/library', 'weekly', '0.9'],
  ['/v3/sections', 'weekly', '0.7'],
  ['/v3/lectures', 'weekly', '0.6'],
  ['/v3/greats', 'weekly', '0.6'],
  ['/v3/worship', 'monthly', '0.5'],
  ['/v3/worship/qibla', 'monthly', '0.4'],
  ['/v3/worship/adhkar', 'monthly', '0.5'],
  ['/v3/questions', 'monthly', '0.5'],
  ['/v3/council', 'monthly', '0.5'],
  ['/v3/suggestions', 'monthly', '0.3'],
  ['/v3/sponsors', 'monthly', '0.3'],
  ['/v3/members', 'monthly', '0.4'],
  ['/v3/about.html', 'monthly', '0.4'],
  ['/v3/contact.html', 'monthly', '0.3'],
  ['/v3/terms.html', 'yearly', '0.2'],
  ['/v3/privacy.html', 'yearly', '0.2'],
  ['/v3/refund.html', 'yearly', '0.2'],
  ['/v3/subscription.html', 'monthly', '0.4']
];

function json(status, payload, cacheSeconds) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cacheSeconds ? 'public, max-age=' + cacheSeconds : 'no-store'
    }
  });
}

export function lessonUrl(slug) {
  return SITE_ORIGIN + '/v3/lesson/' + slug;
}

export function thumbnailFor(meta) {
  return meta && meta.youtubeId ? SITE_ORIGIN + '/api/og/lesson/' + meta.slug + '.jpg' : HERO_IMAGE;
}

export function durationLabel(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!total) return '';
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
}

/* نفس تبسيط النص المستخدم في المكتبة: الحركات والتطويل لا تفرق بين نتيجة وأخرى. */
export function normalizeText(value) {
  return String(value == null ? '' : value).normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670]/g, '').replace(/\u0640/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .toLocaleLowerCase('ar').trim();
}

/* الفيديو من القناة يُعامل معاملة الدرس، بمجموعته ورقم حلقته. */
export function youtubeLessons(items, seriesList) {
  const names = {};
  (Array.isArray(seriesList) ? seriesList : []).forEach(function (series) {
    if (series && series.id) names[String(series.id)] = String(series.name || series.id);
  });
  return (Array.isArray(items) ? items : []).filter(function (video) {
    return video && /^[A-Za-z0-9_-]{11}$/.test(String(video.id || '')) && String(video.title || '').trim();
  }).map(function (video) {
    const id = String(video.series || '');
    const name = id ? (names[id] || (/^[a-z0-9_-]+$/i.test(id) ? '' : id)) : '';
    return {
      id: 'youtube:' + video.id,
      youtubeId: String(video.id),
      title: String(video.title).trim(),
      kind: 'video',
      collection: id,
      section: name || 'فيديوهات القناة',
      series: name,
      number: Number(video.episode) > 0 ? Number(video.episode) : 0,
      date: video.published ? String(video.published) : '',
      description: ''
    };
  });
}

async function readLectures(env, fetchImpl) {
  const raw = String((env && env.SUPABASE_URL) || '').replace(/[\uFEFF\u200B\s]/g, '').replace(/\/+$/, '');
  const key = String((env && (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY)) || '').trim();
  if (!raw || !key) return [];
  let origin;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/') return [];
    origin = parsed.origin;
  } catch {
    return [];
  }
  try {
    const response = await fetchImpl(origin + '/rest/v1/lectures?status=eq.published&select=id,title,description,starts_at,category,sheikh,recording_url,stream_url,content_type,duration_seconds&order=starts_at.desc.nullslast&limit=200', {
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000)
    });
    if (!response || !response.ok) return [];
    const rows = await response.json();
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function readLibrary(request, env, fetchImpl) {
  try {
    const items = await publicLibraryCatalog(request, env, fetchImpl);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

async function readYoutube(options) {
  if (!options || typeof options.loadYoutube !== 'function') return { items: [], series: [] };
  try {
    const result = await options.loadYoutube();
    return {
      items: result && Array.isArray(result.items) ? result.items : [],
      series: result && Array.isArray(result.series) ? result.series : []
    };
  } catch {
    return { items: [], series: [] };
  }
}

/* كل درس منشور، من كل مصدر، بشكله الموحّد. */
export async function lessonCatalog(request, env, fetchImpl, options) {
  const origin = new URL(request.url).origin;
  const archive = await loadArchiveLessons(env, origin);
  const [library, lectures, youtube] = await Promise.all([
    readLibrary(request, env, fetchImpl),
    readLectures(env, fetchImpl),
    readYoutube(options)
  ]);
  const fromLibrary = library.map(function (item) {
    return {
      id: item.id,
      title: item.title,
      kind: item.kind === 'video' ? 'video' : item.kind === 'audio' ? 'audio' : 'document',
      section: String(item.categoryName || item.category || ''),
      series: '',
      sheikh: '',
      number: 0,
      date: String(item.uploadedAt || ''),
      description: '',
      audioUrl: item.url
    };
  });
  const fromLectures = lectures.map(function (row) {
    return {
      id: row.id,
      title: row.title,
      description: row.description || '',
      kind: row.content_type === 'video' || row.content_type === 'audio' ? row.content_type : (row.recording_url || row.stream_url ? 'video' : 'document'),
      section: String(row.category || ''),
      series: '',
      sheikh: String(row.sheikh || ''),
      number: 0,
      date: String(row.starts_at || ''),
      audioUrl: row.recording_url || row.stream_url || '',
      durationSeconds: Number(row.duration_seconds) || 0
    };
  });
  const lessons = archive.lessons.concat(youtubeLessons(youtube.items, youtube.series), fromLibrary, fromLectures);
  return { lessons, archiveState: archive.state };
}

function summarize(item) {
  const slug = slugForItem(item);
  return {
    slug,
    url: lessonUrl(slug),
    title: item.title,
    kind: item.kind || 'document',
    category: String(item.section || ''),
    series: String(item.series || ''),
    sheikh: String(item.sheikh || ''),
    publishedAt: String(item.date || ''),
    durationSeconds: Number(item.durationSeconds) || 0,
    thumbnail: item.youtubeId ? SITE_ORIGIN + '/api/og/lesson/' + slug + '.jpg' : HERO_IMAGE
  };
}

function relatedLessons(lessons, meta, limit) {
  const section = String(meta.collection || '');
  if (!section) return [];
  const current = Number(meta.number) || 0;
  const siblings = lessons.filter(function (item) {
    return item && item.collection === section && slugForItem(item) !== meta.slug;
  }).sort(function (a, b) {
    return Math.abs((Number(a.number) || 0) - current) - Math.abs((Number(b.number) || 0) - current) ||
      (Number(a.number) || 0) - (Number(b.number) || 0);
  });
  return siblings.slice(0, Math.max(0, limit)).map(summarize);
}

function lessonPayload(meta, lessons) {
  const url = lessonUrl(meta.slug);
  const description = meta.description || [meta.title, meta.section, meta.series, SITE_NAME]
    .filter(function (part, index, list) { return part && list.indexOf(part) === index; })
    .join(' · ');
  return {
    lesson: {
      slug: meta.slug,
      url,
      title: meta.title,
      description,
      kind: meta.kind,
      durationSeconds: meta.durationSeconds || 0,
      duration: durationLabel(meta.durationSeconds),
      category: meta.section || '',
      series: meta.series || '',
      sheikh: meta.sheikh || '',
      publishedAt: meta.date || '',
      thumbnail: thumbnailFor(meta),
      mediaUrl: meta.youtubeId ? 'https://www.youtube.com/watch?v=' + meta.youtubeId : absoluteMedia(meta.audioUrl),
      embedUrl: meta.youtubeId ? 'https://www.youtube-nocookie.com/embed/' + meta.youtubeId + '?rel=0' : '',
      youtubeId: meta.youtubeId || '',
      sourceUrl: meta.sourceUrl || '',
      number: meta.number || 0,
      related: relatedLessons(lessons, meta, 6)
    },
    share: {
      url,
      title: meta.title,
      description,
      image: thumbnailFor(meta),
      type: 'article',
      siteName: SITE_NAME
    }
  };
}

function absoluteMedia(value) {
  const raw = String(value || '');
  if (!raw) return '';
  if (/^https:\/\//i.test(raw)) return raw;
  return SITE_ORIGIN + (raw.charAt(0) === '/' ? raw : '/' + raw);
}

async function lessonRoute(request, env, fetchImpl, options) {
  const match = LESSON_API_PATH.exec(new URL(request.url).pathname);
  if (!match) return null;
  if (!['GET', 'HEAD'].includes(request.method)) return json(405, { error: 'طريقة الطلب غير مدعومة.' });
  const slug = match[1];
  let result;
  try {
    result = await resolveLesson(slug, { request, env, fetchImpl, channelId: options && options.channelId });
  } catch {
    return json(503, { error: 'تعذر تحميل الدرس الآن.' });
  }
  if (!result.meta) {
    if (result.state === 'unknown') return json(503, { error: 'تعذر التحقق من الدرس الآن.', slug });
    return json(404, { error: 'الدرس غير موجود.', slug });
  }
  let catalog = { lessons: [] };
  if (result.meta.collection) {
    try { catalog = await lessonCatalog(request, env, fetchImpl, options); } catch { catalog = { lessons: [] }; }
  }
  const payload = lessonPayload(result.meta, catalog.lessons);
  const body = request.method === 'HEAD' ? null : JSON.stringify(payload);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*'
    }
  });
}

async function searchRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  if (url.pathname !== SEARCH_PATH) return null;
  if (!['GET', 'HEAD'].includes(request.method)) return json(405, { error: 'طريقة الطلب غير مدعومة.' });
  const query = String(url.searchParams.get('q') || '').trim();
  const requested = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), SEARCH_LIMIT_MAX) : SEARCH_LIMIT_DEFAULT;
  if (query.length < 2) return json(400, { error: 'اكتب حرفين على الأقل للبحث.', query, count: 0, results: [] });
  let catalog;
  try {
    catalog = await lessonCatalog(request, env, fetchImpl, options);
  } catch {
    return json(503, { error: 'تعذر البحث الآن.' });
  }
  const needle = normalizeText(query);
  const scored = [];
  const seen = {};
  catalog.lessons.forEach(function (item) {
    const slug = slugForItem(item);
    if (!slug || seen[slug]) return;
    const title = normalizeText(item.title);
    const rest = normalizeText([item.section, item.series, item.sheikh, item.description].join(' '));
    let score = 0;
    if (title === needle) score = 100;
    else if (title.indexOf(needle) === 0) score = 80;
    else if (title.indexOf(needle) >= 0) score = 60;
    else if (rest.indexOf(needle) >= 0) score = 30;
    if (!score) return;
    seen[slug] = true;
    scored.push({ score, item, slug });
  });
  scored.sort(function (a, b) {
    return b.score - a.score || String(b.item.date || '').localeCompare(String(a.item.date || ''));
  });
  const results = scored.slice(0, limit).map(function (entry) {
    const summary = summarize(entry.item);
    summary.score = entry.score;
    return summary;
  });
  const body = request.method === 'HEAD' ? null : JSON.stringify({ query, count: results.length, total: scored.length, results });
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=120',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*'
    }
  });
}

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function isoDate(value) {
  const raw = String(value || '');
  if (!raw || !Number.isFinite(Date.parse(raw))) return '';
  return new Date(raw).toISOString().slice(0, 10);
}

/* خريطة الموقع: الصفحات الثابتة ثم كل درس له صفحة. تُبنى من نفس البيانات التي تُبنى منها الصفحات. */
export async function sitemapRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  if (url.pathname !== '/sitemap.xml') return null;
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  let lessons = [];
  try {
    const catalog = await lessonCatalog(request, env, fetchImpl, options);
    lessons = catalog.lessons;
  } catch { lessons = []; }
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  SITE_PAGES.forEach(function (page) {
    lines.push('  <url><loc>' + escapeXml(SITE_ORIGIN + page[0]) + '</loc><changefreq>' + page[1] + '</changefreq><priority>' + page[2] + '</priority></url>');
  });
  const seen = {};
  lessons.forEach(function (item) {
    const slug = slugForItem(item);
    if (!slug || seen[slug]) return;
    seen[slug] = true;
    const lastmod = isoDate(item.date);
    lines.push('  <url><loc>' + escapeXml(lessonUrl(slug)) + '</loc>' +
      (lastmod ? '<lastmod>' + lastmod + '</lastmod>' : '') +
      '<changefreq>monthly</changefreq><priority>0.6</priority></url>');
  });
  lines.push('</urlset>');
  const xml = lines.join('\n');
  return new Response(request.method === 'HEAD' ? null : xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function lessonsApiRoute(request, env, fetchImpl, options) {
  const lesson = await lessonRoute(request, env, fetchImpl, options);
  if (lesson) return lesson;
  return searchRoute(request, env, fetchImpl, options);
}
