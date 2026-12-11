'use strict';

/**
 * Per-lesson page: /v3/lesson/<slug>
 *
 * كل درس أو مقطع له عنوان خاص به، ويُفتح بصفحة الموقع نفسها (/v3/) ثم يبني العرض من البيانات.
 * لكن بطاقة المشاركة (واتساب/تيليجرام/X) لا تشغّل جافاسكربت: لذلك يكتب العامل هنا عنوان الدرس
 * ووصفه وصورته في رأس الصفحة قبل إرسالها. لا يُنشأ محتوى جديد؛ كل ما يُكتب مأخوذ من بيانات
 * الموقع نفسها (أرشيف المجالس، المكتبة في Supabase، المحاضرات، فيديوهات القناة).
 *
 * العنوان القانوني والصورة دائمًا على horrass96.com، لا على نطاق العامل.
 */

export const SITE_ORIGIN = 'https://horrass96.com';
export const LESSON_PATH = /^\/v3\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\/?$/;
export const OG_IMAGE_PATH = /^\/api\/og\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\.jpg$/;
export const SITE_NAME = 'استراحة أهل الأثر';

import { publicLibraryItem } from './public-api.js';
const DEFAULT_IMAGE = SITE_ORIGIN + '/v3/hero-featured.jpg';
const YOUTUBE_THUMB = /^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/hqdefault\.jpg$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const ARCHIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/;
const RELEASE_FILE = /^(?:majlis-\d{3,4}|estraha-\d{3,6}|academy-\d{3,6}|recrdings-\d{1,6})(?:-faststart)?\.(mp3|m4a)$/;
const ARCHIVE_FILE = /^[^/\\]+\.(mp3|m4a|ogg|opus|wav|flac)$/i;

export function lessonSlugFromPath(pathname) {
  const match = LESSON_PATH.exec(String(pathname || ''));
  return match ? match[1] : null;
}

export function ogImageSlugFromPath(pathname) {
  const match = OG_IMAGE_PATH.exec(String(pathname || ''));
  return match ? match[1] : null;
}

function slugText(value) {
  return String(value == null ? '' : value)
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 110);
}

/* نفس القاعدة في المتصفح (app/v3/lesson-model.js): الرابط من هوية المادة لا من ترتيبها. */
export function slugForItem(item) {
  if (!item) return '';
  const youtubeId = String(item.youtubeId || '');
  if (YOUTUBE_ID.test(youtubeId)) return 'youtube-' + youtubeId;
  const id = String(item.id || '');
  if (id.indexOf('youtube:') === 0 && YOUTUBE_ID.test(id.slice(8))) return 'youtube-' + id.slice(8);
  if (UUID.test(id)) return id.toLowerCase();
  if (id.indexOf('release:') === 0) return slugText(id.slice(8));
  if (id.indexOf('archive:') === 0) return slugText('archive-' + id.slice(8).replace(/\//g, '-'));
  return slugText(id);
}

/* الأرشيف العام كما يراه الزائر: نفس شروط app/v3/library-media.js، بلا أي إضافة. */
export function archiveLessons(data) {
  if (!data || data.published !== true || !Array.isArray(data.items)) return [];
  const collections = {};
  (Array.isArray(data.collections) ? data.collections : []).forEach(function (collection) {
    if (collection && collection.id) collections[String(collection.id)] = collection;
  });
  const lessons = [];
  data.items.forEach(function (entry) {
    if (!entry || typeof entry !== 'object') return;
    const title = String(entry.title || '').trim();
    if (!title) return;
    const collectionId = entry.collection ? String(entry.collection) : (entry.group ? String(entry.group).trim() : '');
    const declared = collections[collectionId];
    if (declared && declared.hidden === true) return;
    const video = String(entry.kind || '') === 'video';
    const youtubeId = video && YOUTUBE_ID.test(String(entry.youtubeId || '')) ? String(entry.youtubeId) : '';
    const file = String(entry.file || '');
    const identifier = String(entry.identifier || '');
    const onRelease = entry.release === true;
    let id = '';
    if (video) {
      if (!youtubeId) return;
      id = 'youtube:' + youtubeId;
    } else if (onRelease) {
      if (!RELEASE_FILE.test(file)) return;
      id = 'release:' + file;
    } else {
      if (!ARCHIVE_ID.test(identifier) || !ARCHIVE_FILE.test(file)) return;
      id = 'archive:' + identifier + '/' + file;
    }
    const duration = Number(entry.durationSeconds);
    lessons.push({
      id,
      youtubeId,
      title,
      kind: video ? 'video' : 'audio',
      number: Number(entry.number) > 0 ? Number(entry.number) : 0,
      collection: collectionId,
      section: declared ? String(declared.title || collectionId) : (entry.group ? String(entry.group).trim() : ''),
      series: entry.group ? String(entry.group).trim() : '',
      sheikh: entry.sheikh ? String(entry.sheikh) : '',
      sourceUrl: Number.isInteger(Number(entry.telegramId)) && Number(entry.telegramId) > 0 ? 'https://t.me/horaseosona/' + Number(entry.telegramId) : '',
      date: entry.date ? String(entry.date) : '',
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 0,
      audioUrl: video ? '' : (onRelease ? '/audio/' + file : 'https://archive.org/download/' + identifier + '/' + encodeURIComponent(file))
    });
  });
  return lessons;
}

function normalize(item, slug) {
  const youtubeId = String(item.youtubeId || (String(item.id || '').indexOf('youtube:') === 0 ? String(item.id).slice(8) : ''));
  const kind = YOUTUBE_ID.test(youtubeId) ? 'video' : String(item.kind || item.content_type || '').toLowerCase();
  const date = String(item.date || item.uploadedAt || item.starts_at || item.created_at || '');
  const section = String(item.section || item.collectionTitle || item.categoryName || item.category || '');
  const series = String(item.series || item.group || item.sheikh || item.lecturer || '');
  const duration = Number(item.durationSeconds || item.duration_seconds);
  return {
    slug,
    title: String(item.title || '').trim(),
    description: String(item.description || '').trim(),
    kind: kind === 'video' || kind === 'audio' ? kind : 'document',
    youtubeId: YOUTUBE_ID.test(youtubeId) ? youtubeId : '',
    audioUrl: String(item.audioUrl || item.recording_url || item.stream_url || item.url || ''),
    date,
    section,
    series,
    sheikh: String(item.sheikh || '').trim(),
    sourceUrl: String(item.sourceUrl || ''),
    collection: String(item.collection || ''),
    number: Number(item.number) > 0 ? Number(item.number) : 0,
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 0
  };
}

/* A lesson resolved from whatever the site already publishes. Pure: no network here. */
export function pickLesson(slug, sources) {
  if (!SLUG.test(String(slug || ''))) return null;
  const wanted = String(slug);
  const archive = Array.isArray(sources && sources.archive) ? sources.archive : [];
  for (const item of archive) {
    if (slugForItem(item) === wanted) return normalize(item, wanted);
  }
  const library = Array.isArray(sources && sources.library) ? sources.library : [];
  for (const item of library) {
    if (String(item.id || '').toLowerCase() === wanted.toLowerCase()) {
      return normalize({
        title: item.title,
        kind: item.kind,
        date: item.uploadedAt,
        section: item.categoryName || item.category,
        url: item.url
      }, wanted);
    }
  }
  const lecture = sources && sources.lecture;
  if (lecture && String(lecture.id || '').toLowerCase() === wanted.toLowerCase()) {
    return normalize({
      title: lecture.title,
      description: lecture.description,
      kind: lecture.content_type || (lecture.recording_url || lecture.stream_url ? 'video' : ''),
      date: lecture.starts_at,
      section: lecture.category,
      series: lecture.sheikh,
      recording_url: lecture.recording_url,
      stream_url: lecture.stream_url,
      duration_seconds: lecture.duration_seconds
    }, wanted);
  }
  const youtube = sources && sources.youtube;
  if (youtube && YOUTUBE_ID.test(String(youtube.id || '')) && wanted === 'youtube-' + youtube.id) {
    return normalize({
      title: youtube.title,
      description: youtube.description,
      youtubeId: youtube.id,
      date: youtube.published,
      section: youtube.series,
      series: youtube.series
    }, wanted);
  }
  return null;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function lessonDescription(meta) {
  const given = String(meta.description || '').replace(/\s+/g, ' ').trim();
  if (given) return given.slice(0, 200);
  const parts = [meta.title];
  if (meta.section && meta.section !== meta.title) parts.push(meta.section);
  if (meta.series && meta.series !== meta.section) parts.push(meta.series);
  parts.push(SITE_NAME);
  return parts.join(' · ').slice(0, 200);
}

export function lessonHeadTags(meta) {
  if (!meta || !SLUG.test(String(meta.slug || ''))) return '';
  const url = SITE_ORIGIN + '/v3/lesson/' + meta.slug;
  const image = meta.youtubeId ? SITE_ORIGIN + '/api/og/lesson/' + meta.slug + '.jpg' : DEFAULT_IMAGE;
  const title = String(meta.title).indexOf(SITE_NAME) >= 0 ? meta.title : meta.title + ' | ' + SITE_NAME;
  const description = lessonDescription(meta);
  const published = meta.date && Number.isFinite(Date.parse(meta.date)) ? new Date(meta.date).toISOString() : '';
  const lines = [
    '<title>' + escapeHtml(title) + '</title>',
    '<meta name="description" content="' + escapeHtml(description) + '">',
    '<link rel="canonical" href="' + escapeHtml(url) + '">',
    '<meta property="og:type" content="article">',
    '<meta property="og:site_name" content="' + escapeHtml(SITE_NAME) + '">',
    '<meta property="og:locale" content="ar_AR">',
    '<meta property="og:title" content="' + escapeHtml(meta.title) + '">',
    '<meta property="og:description" content="' + escapeHtml(description) + '">',
    '<meta property="og:url" content="' + escapeHtml(url) + '">',
    '<meta property="og:image" content="' + escapeHtml(image) + '">',
    '<meta property="og:image:alt" content="' + escapeHtml(meta.title) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + escapeHtml(meta.title) + '">',
    '<meta name="twitter:description" content="' + escapeHtml(description) + '">',
    '<meta name="twitter:image" content="' + escapeHtml(image) + '">'
  ];
  if (published) lines.push('<meta property="article:published_time" content="' + published + '">');
  return lines.join('\n');
}

/*
 * رابط فهرس الدروس وملف أنماطه: يُضاف إلى جسم صفحة الدرس وإلى عروض /v3، فتصبح كل
 * صفحة درس على بعد نقرة واحدة من صفحة فهرس مفهرسة، لا من خريطة الموقع وحدها.
 */
export const LESSON_INDEX_STYLES = '<link rel="stylesheet" href="/v3/lessons.css">';

export function lessonIndexNavHtml() {
  return '<nav class="lesson-index-nav" aria-label="فهرس الدروس">' +
    '<a href="/v3/lessons">فهرس كل الدروس</a>' +
    '<a href="/v3/library">المكتبة</a>' +
    '<a href="/v3/">الرئيسية</a>' +
    '</nav>';
}

/* يضيف رابط الفهرس قبل نهاية الجسم، ومرة واحدة فقط. */
export function injectLessonIndexNav(html) {
  const source = String(html || '');
  if (!source || source.indexOf('lesson-index-nav') >= 0) return source;
  if (/<\/body>/i.test(source)) return source.replace(/<\/body>/i, lessonIndexNavHtml() + '\n</body>');
  return source + lessonIndexNavHtml();
}

/* The page's own head is replaced, not extended: a crawler must never see two og:title tags. */
export function injectLessonHead(html, meta, extra) {
  const tags = lessonHeadTags(meta);
  if (!tags) return String(html || '');
  const robots = extra && extra.noindex ? '<meta name="robots" content="noindex,follow">' : '';
  const stripped = String(html || '')
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
  if (!/<\/head>/i.test(stripped)) return stripped;
  const extraTags = [robots, LESSON_INDEX_STYLES].filter(Boolean).join('\n');
  return stripped.replace(/<\/head>/i, tags + (extraTags ? '\n' + extraTags : '') + '\n</head>');
}

async function readArchive(env, origin) {
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') return { state: 'unknown', data: null };
  try {
    const response = await env.ASSETS.fetch(new Request(new URL('/v3/archive-audio.json', origin).href, { headers: { Accept: 'application/json' } }));
    if (!response || !response.ok) return { state: 'unknown', data: null };
    return { state: 'ok', data: await response.json() };
  } catch {
    return { state: 'unknown', data: null };
  }
}

/* نفس قائمة الأرشيف التي يراها الزائر، لبقية المسارات (واجهة الدرس وخريطة الموقع). */
export async function loadArchiveLessons(env, origin) {
  const archive = await readArchive(env, origin || SITE_ORIGIN);
  return { state: archive.state, lessons: archive.state === 'ok' ? archiveLessons(archive.data) : [] };
}

async function readLibraryItem(request, env, fetchImpl, id) {
  if (!UUID.test(String(id || ''))) return { state: 'missing', item: null };
  try {
    const item = await publicLibraryItem(request, env, fetchImpl, id);
    return { state: 'ok', item };
  } catch {
    return { state: 'unknown', item: null };
  }
}

function supabaseOrigin(env) {
  const raw = String((env && env.SUPABASE_URL) || '').replace(/[\uFEFF\u200B\s]/g, '').replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

async function readLecture(env, fetchImpl, id) {
  if (!UUID.test(String(id || ''))) return { state: 'missing', row: null };
  const origin = supabaseOrigin(env);
  const key = String((env && (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY)) || '').trim();
  if (!origin || !key) return { state: 'unknown', row: null };
  try {
    const url = origin + '/rest/v1/lectures?id=eq.' + encodeURIComponent(id) + '&status=eq.published' +
      '&select=id,title,description,starts_at,category,sheikh,recording_url,stream_url,content_type';
    const response = await fetchImpl(url, {
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000)
    });
    if (!response || !response.ok) return { state: 'unknown', row: null };
    const rows = await response.json();
    return { state: 'ok', row: Array.isArray(rows) && rows.length ? rows[0] : null };
  } catch {
    return { state: 'unknown', row: null };
  }
}

/* فيديوهات القناة: بالمعرّف أولًا (وحدة حصة واحدة)، وإن لم يوجد مفتاح فمن تغذية القناة العامة. */
async function readYouTubeVideo(env, fetchImpl, videoId, channelId) {
  if (!YOUTUBE_ID.test(String(videoId || ''))) return { state: 'missing', video: null };
  const key = String((env && env.YOUTUBE_API_KEY) || '').trim();
  if (key) {
    try {
      const api = 'https://www.googleapis.com/youtube/v3/videos?part=snippet&id=' + encodeURIComponent(videoId) + '&key=' + encodeURIComponent(key);
      const response = await fetchImpl(api, { signal: AbortSignal.timeout(5000) });
      if (response && response.ok) {
        const json = await response.json();
        const snippet = json && Array.isArray(json.items) && json.items[0] && json.items[0].snippet;
        if (snippet && typeof snippet.title === 'string' && snippet.title.trim()) {
          return { state: 'ok', video: { id: videoId, title: snippet.title.trim(), description: typeof snippet.description === 'string' ? snippet.description : '', published: snippet.publishedAt || '', series: '' } };
        }
        return { state: 'missing', video: null };
      }
    } catch { /* fall through to the feed */ }
  }
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(String(channelId || ''))) return { state: 'unknown', video: null };
  try {
    const response = await fetchImpl('https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(channelId), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HaressLesson/1.0)' },
      signal: AbortSignal.timeout(5000)
    });
    if (!response || !response.ok) return { state: 'unknown', video: null };
    const xml = await response.text();
    const entries = String(xml).match(/<entry>[\s\S]*?<\/entry>/g) || [];
    for (const entry of entries) {
      const id = (entry.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/) || [])[1];
      if (id !== videoId) continue;
      const title = (entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
      const published = (entry.match(/<published>([^<]+)<\/published>/) || [])[1] || '';
      return {
        state: 'ok',
        video: {
          id,
          title: title.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim(),
          description: '',
          published,
          series: ''
        }
      };
    }
    return { state: 'missing', video: null };
  } catch {
    return { state: 'unknown', video: null };
  }
}

/* state: found | missing | unknown (unknown = the source could not answer, so the page still
   serves normally instead of claiming the lesson does not exist). */
export async function resolveLesson(slug, options) {
  const request = options.request;
  const env = options.env || {};
  const fetchImpl = options.fetchImpl;
  const origin = new URL(request.url).origin;
  if (!SLUG.test(String(slug || ''))) return { state: 'missing', meta: null };

  const archive = await readArchive(env, origin);
  const lessons = archive.state === 'ok' ? archiveLessons(archive.data) : [];

  if (String(slug).indexOf('youtube-') === 0) {
    const videoId = String(slug).slice(8);
    const fromArchive = pickLesson(slug, { archive: lessons });
    if (fromArchive) return { state: 'found', meta: fromArchive };
    const youtube = await readYouTubeVideo(env, fetchImpl, videoId, options.channelId);
    const meta = pickLesson(slug, { youtube: youtube.video });
    if (meta) return { state: 'found', meta };
    return { state: youtube.state === 'unknown' ? 'unknown' : 'missing', meta: null };
  }

  if (UUID.test(String(slug))) {
    const library = await readLibraryItem(request, env, fetchImpl, slug);
    if (library.item) {
      const meta = pickLesson(slug, { library: [library.item] });
      if (meta) return { state: 'found', meta };
    }
    const lecture = await readLecture(env, fetchImpl, slug);
    if (lecture.row) {
      const meta = pickLesson(slug, { lecture: lecture.row });
      if (meta) return { state: 'found', meta };
    }
    const unknown = library.state === 'unknown' || lecture.state === 'unknown';
    return { state: unknown ? 'unknown' : 'missing', meta: null };
  }

  const meta = pickLesson(slug, { archive: lessons });
  if (meta) return { state: 'found', meta };
  return { state: archive.state === 'ok' ? 'missing' : 'unknown', meta: null };
}

function pageHeaders(extra) {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    Vary: 'Accept, Authorization, Cookie',
    ...(extra || {})
  };
}

/* GET /v3/lesson/<slug>: the v3 page itself, with the lesson's own head. */
export async function lessonPageRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  const slug = lessonSlugFromPath(url.pathname);
  if (slug === null) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(JSON.stringify({ error: 'طريقة الطلب غير مدعومة.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD', 'Cache-Control': 'no-store' }
    });
  }
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') return null;
  const asset = await env.ASSETS.fetch(new Request(new URL('/v3/', url.origin).href, { method: 'GET' }));
  if (!asset || !asset.ok) return asset || null;
  const html = await asset.text();
  let result = { state: 'unknown', meta: null };
  try {
    result = await resolveLesson(slug, { request, env, fetchImpl, channelId: options && options.channelId });
  } catch { /* a broken source must not take the page down */ }
  /*
   * درس بلا وسائط (صفحة دورة أو محاضرة لم تُسجَّل بعد) لا شيء فيه يُفهرس: يُعلَّم
   * noindex,follow حتى يبقى رابطه نافعًا ولا يزاحم صفحات الدروس التي فيها مادة.
   * وحين يتعذّر حلّ الدرس لا نُعلّم شيئًا، فلا تُستبعد صفحة سليمة بسبب انقطاع مصدر.
   */
  const mediaLess = Boolean(result.meta) && !result.meta.youtubeId && !result.meta.audioUrl;
  const withHead = result.meta ? injectLessonHead(html, result.meta, { noindex: mediaLess }) : html;
  const body = injectLessonIndexNav(withHead);
  const headers = pageHeaders();
  for (const [name, value] of Object.entries((options && options.securityHeaders) || {})) headers[name] = value;
  if (result.state === 'missing') headers['Cache-Control'] = 'public, max-age=60';
  return new Response(request.method === 'HEAD' ? null : body, {
    status: result.state === 'missing' ? 404 : 200,
    headers
  });
}

/* /api/og/lesson/<slug>.jpg — صورة البطاقة تُقدَّم من نطاق الموقع نفسه.
   لفيديو يوتيوب تُنسخ الصورة المصغّرة إلى هنا؛ ولا يُقبل أي مصدر آخر. */
export async function lessonOgImageRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  const slug = ogImageSlugFromPath(url.pathname);
  if (slug === null) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } });
  }
  const fallback = () => new Response(null, { status: 302, headers: { Location: '/v3/hero-featured.jpg', 'Cache-Control': 'public, max-age=600' } });
  let meta = null;
  try {
    const result = await resolveLesson(slug, { request, env, fetchImpl, channelId: options && options.channelId });
    meta = result.meta;
  } catch { meta = null; }
  if (!meta || !meta.youtubeId) return fallback();
  const source = 'https://i.ytimg.com/vi/' + meta.youtubeId + '/hqdefault.jpg';
  if (!YOUTUBE_THUMB.test(source)) return fallback();
  try {
    const response = await fetchImpl(source, { signal: AbortSignal.timeout(5000) });
    if (!response || !response.ok) return fallback();
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 512 * 1024) return fallback();
    return new Response(request.method === 'HEAD' ? null : bytes, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch {
    return fallback();
  }
}
