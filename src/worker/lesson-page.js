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
import { readYoutubeSnapshot, snapshotVideo } from './youtube-snapshot.js';
import {
  stripHomeBlocks,
  setBodyClass,
  replaceInner,
  patchOpenTag,
  unhideTag,
  hideTag
} from './v3-page-shell.js';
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
      startSeconds: Number(entry.startSeconds) > 0 ? Math.round(Number(entry.startSeconds)) : 0,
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
    id: String(item.id || ''),
    title: String(item.title || '').trim(),
    description: String(item.description || '').trim(),
    kind: kind === 'video' || kind === 'audio' ? kind : 'document',
    youtubeId: YOUTUBE_ID.test(youtubeId) ? youtubeId : '',
    startSeconds: Number(item.startSeconds) > 0 ? Math.round(Number(item.startSeconds)) : 0,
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
        id: item.id,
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
      id: lecture.id,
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
      id: 'youtube:' + youtube.id,
      title: youtube.title,
      description: youtube.description,
      youtubeId: youtube.id,
      date: youtube.published,
      section: youtube.series,
      series: youtube.series,
      durationSeconds: youtube.durationSeconds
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

/*
 * فيديوهات القناة: اللقطة المنشورة أولًا (/v3/youtube-archive.json)، ثم الـAPI بالمعرّف
 * (وحدة حصة واحدة)، ثم تغذية القناة العامة. اللقطة أولًا لأنها الجزء الثابت: نداء يوتيوب
 * قد يفشل بمهلة أو بحد استخدام، وكان الفشل يُقرأ «الفيديو غير موجود» فترد الصفحة 404
 * لفيديو قائم. الفيديو الجديد الذي لم تدخل اللقطة بعد يُحلّ من الـAPI كالسابق.
 */
async function readYouTubeVideo(env, fetchImpl, videoId, channelId, origin) {
  if (!YOUTUBE_ID.test(String(videoId || ''))) return { state: 'missing', video: null };
  const snapshot = await readYoutubeSnapshot(env, origin);
  const known = snapshotVideo(snapshot.body, videoId);
  if (known) return { state: 'ok', video: known };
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
  if (!SLUG.test(String(slug || ''))) return { state: 'missing', meta: null, lessons: [] };

  const archive = await readArchive(env, origin);
  const lessons = archive.state === 'ok' ? archiveLessons(archive.data) : [];

  if (String(slug).indexOf('youtube-') === 0) {
    const videoId = String(slug).slice(8);
    const fromArchive = pickLesson(slug, { archive: lessons });
    if (fromArchive) return { state: 'found', meta: fromArchive, lessons };
    const youtube = await readYouTubeVideo(env, fetchImpl, videoId, options.channelId, origin);
    const meta = pickLesson(slug, { youtube: youtube.video });
    if (meta) return { state: 'found', meta, lessons };
    return { state: youtube.state === 'unknown' ? 'unknown' : 'missing', meta: null, lessons };
  }

  if (UUID.test(String(slug))) {
    const library = await readLibraryItem(request, env, fetchImpl, slug);
    if (library.item) {
      const meta = pickLesson(slug, { library: [library.item] });
      if (meta) return { state: 'found', meta, lessons };
    }
    const lecture = await readLecture(env, fetchImpl, slug);
    if (lecture.row) {
      const meta = pickLesson(slug, { lecture: lecture.row });
      if (meta) return { state: 'found', meta, lessons };
    }
    const unknown = library.state === 'unknown' || lecture.state === 'unknown';
    return { state: unknown ? 'unknown' : 'missing', meta: null, lessons };
  }

  const meta = pickLesson(slug, { archive: lessons });
  if (meta) return { state: 'found', meta, lessons };
  return { state: archive.state === 'ok' ? 'missing' : 'unknown', meta: null, lessons };
}

/* ---------- جسم الدرس يُكتب في الصفحة على السيرفر ---------- */

const LESSON_SECTION = /<(section)\b[^>]*\bid="lesson"[^>]*>/i;
const LESSON_BODY = /<(div)\b[^>]*\bid="lessonBody"[^>]*>/i;
const LESSON_STATUS = /<(div)\b[^>]*\bid="lessonStatus"[^>]*>/i;

/* التاريخ كما يقرأه الزائر بالعربية؛ وحين لا يتوفر التنسيق يبقى التاريخ الميلادي. */
export function arabicDate(value) {
  const time = Date.parse(String(value == null ? '' : value));
  if (!Number.isFinite(time)) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(time));
  } catch {
    return new Date(time).toISOString().slice(0, 10);
  }
}

export function durationLabel(seconds) {
  const total = Math.floor(Number(seconds));
  if (!Number.isFinite(total) || total <= 0) return '';
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secondsLeft = total % 60;
  const pad = (part) => String(part).padStart(2, '0');
  return hours ? hours + ':' + pad(minutes) + ':' + pad(secondsLeft) : minutes + ':' + pad(secondsLeft);
}

/* سطر واحد: التاريخ، القسم، السلسلة، المدة. المجهول يُحذف ولا يُختلق. */
export function lessonMetaLine(meta) {
  const parts = [arabicDate(meta && meta.date), meta && meta.section, meta && meta.series];
  const seen = new Set();
  const kept = [];
  for (const part of parts) {
    const text = String(part == null ? '' : part).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    kept.push(text);
  }
  const duration = durationLabel(meta && meta.durationSeconds);
  if (duration) kept.push(duration);
  return kept.join(' · ');
}

/* ما يُكتب في href أو src: مسار داخلي أو https، ولا شيء آخر. */
export function safeMediaUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (raw.charAt(0) === '/' && raw.charAt(1) !== '/') return raw;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/* بعض المجالس نُشرت على أجزاء، والجزء مكتوب في العنوان: «(جزء 2)».
   نفس قاعدة app/v3/lesson-model.js حتى يرى الزاحف نفس ترتيب الزائر. */
function partOf(item) {
  const explicit = Number(item && item.part);
  if (explicit > 0) return explicit;
  const match = /\(\s*جزء\s*(\d+)\s*\)/.exec(String((item && item.title) || ''));
  return match ? Number(match[1]) : 0;
}

export function orderKey(item) {
  return (Number(item && item.number) || 0) * 1000 + partOf(item);
}

/* السابق والتالي داخل نفس المجموعة، بنفس ترتيب المتصفح. */
export function lessonNeighbors(items, item) {
  const current = slugForItem(item);
  const collection = String((item && (item.collection || item.group)) || '');
  if (!collection || !current) return { previous: null, next: null };
  const siblings = (Array.isArray(items) ? items : []).filter(function (other) {
    if (!other || slugForItem(other) === current) return false;
    return String(other.collection || other.group || '') === collection;
  }).sort(function (a, b) {
    return orderKey(a) - orderKey(b) || String(a.title || '').localeCompare(String(b.title || ''), 'ar');
  });
  const key = orderKey(item);
  if (key <= 0) {
    const all = siblings.concat([item]).sort(function (a, b) {
      return String(a.title || '').localeCompare(String(b.title || ''), 'ar');
    });
    const at = all.indexOf(item);
    return { previous: at > 0 ? all[at - 1] : null, next: at >= 0 && at < all.length - 1 ? all[at + 1] : null };
  }
  let previous = null;
  let next = null;
  siblings.forEach(function (other) {
    const otherKey = orderKey(other);
    if (otherKey <= 0) return;
    if (otherKey < key) previous = other;
    else if (otherKey > key && !next) next = other;
  });
  return { previous, next };
}

/* أحدث الدروس: ما له تاريخ، الأحدث أولًا، بلا تكرار، وبلا الدرس الحالي. */
export function recentLessons(items, limit, excludeSlug) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).filter(function (item) {
    if (!item) return false;
    const slug = slugForItem(item);
    if (!slug || slug === excludeSlug || seen.has(slug)) return false;
    seen.add(slug);
    return Boolean(item.date) && Number.isFinite(Date.parse(String(item.date)));
  }).sort(function (a, b) {
    return Date.parse(String(b.date)) - Date.parse(String(a.date));
  }).slice(0, Math.max(0, Number(limit) || 0));
}

/* رابط درس واحد بصيغة الصفحة نفسها: /v3/lesson/<slug>. */
export function lessonHref(item) {
  const slug = slugForItem(item);
  return SLUG.test(slug) ? '/v3/lesson/' + slug : '';
}

function lessonStepHtml(label, item, extraClass) {
  const href = lessonHref(item);
  if (!href) return '';
  return '<a class="lesson-step' + (extraClass || '') + '" href="' + escapeHtml(href) + '">' +
    '<small>' + escapeHtml(label) + '</small><b>' + escapeHtml(item.title || '') + '</b></a>';
}

/* المشغل: وسم audio أصلي للصوت، وإطار يوتيوب للفيديو. بدون جافاسكربت يعمل الاثنان. */
export function lessonPlayerHtml(meta) {
  const title = escapeHtml(meta && meta.title);
  const youtubeId = String((meta && meta.youtubeId) || '');
  if (YOUTUBE_ID.test(youtubeId)) {
    const id = encodeURIComponent(youtubeId);
    const start = Math.round(Number(meta && meta.startSeconds) || 0);
    return '<div class="lesson-frame"><iframe src="https://www.youtube-nocookie.com/embed/' + id +
      '?rel=0' + (start > 0 ? '&start=' + start : '') + '" title="' + title + '" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>' +
      '<p class="lesson-note">الفيديو من قناة الشيخ على يوتيوب. <a class="lesson-inline-link" href="https://www.youtube.com/watch?v=' + id + (start > 0 ? '&t=' + start + 's' : '') + '">المصدر على يوتيوب ↗</a></p>';
  }
  const audioUrl = safeMediaUrl(meta && meta.audioUrl);
  if (audioUrl) {
    return '<div class="lesson-audio"><audio class="lesson-audio-el" controls preload="metadata" playsinline src="' +
      escapeHtml(audioUrl) + '" aria-label="' + title + '"></audio>' +
      '<p class="lesson-note"><a class="lesson-inline-link" href="' + escapeHtml(audioUrl) + '">رابط ملف التسجيل</a></p></div>';
  }
  return '<p class="lesson-note">لم يُرفق تسجيل بهذا الدرس بعد. <a class="lesson-inline-link" href="/v3/library">تصفّح المكتبة</a></p>';
}

/* قائمة روابط لغير المشغّلين بجافاسكربت، وللزاحف: الصفحة نفسها طريق إلى بقية الدروس. */
export function lessonLinksHtml(lessons, heading) {
  const items = (Array.isArray(lessons) ? lessons : []).map(function (item) {
    const href = lessonHref(item);
    if (!href) return '';
    const when = arabicDate(item.date);
    return '<li><a href="' + escapeHtml(href) + '">' + escapeHtml(item.title || href) + '</a>' +
      (when ? ' <small>' + escapeHtml(when) + '</small>' : '') + '</li>';
  }).filter(Boolean);
  if (!items.length) return '';
  return '<nav class="lesson-more-links" aria-label="' + escapeHtml(heading || 'دروس أخرى') + '">' +
    '<h2>' + escapeHtml(heading || 'دروس أخرى') + '</h2><ul>' + items.join('') + '</ul>' +
    '<p><a href="/v3/lessons">فهرس كل الدروس</a> · <a href="/v3/library">المكتبة</a> · <a href="/v3/">الرئيسية</a></p></nav>';
}

/* جسم صفحة الدرس: نفس العناصر التي يبنيها app/v3/lesson.js بالمعرّفات نفسها،
   فيملأها المتصفح بنفس المحتوى لاحقًا ولا يتكرر شيء. */
export function lessonBodyHtml(meta, lessons) {
  const slug = String((meta && meta.slug) || slugForItem(meta));
  const title = escapeHtml(meta && meta.title);
  const section = String((meta && meta.section) || '').trim();
  const pair = lessonNeighbors(lessons, meta);
  const metaLine = lessonMetaLine(meta);
  const description = String((meta && meta.description) || '').replace(/\s+/g, ' ').trim();
  const steps = [
    pair.previous ? lessonStepHtml('المجلس السابق', pair.previous, '') : '',
    pair.next ? lessonStepHtml('المجلس التالي', pair.next, ' is-next') : ''
  ].join('');
  const others = recentLessons(lessons, 12, slug);
  const crumbs = ['<li><a href="/v3/">الرئيسية</a></li>', '<li><a href="/v3/library">المكتبة</a></li>'];
  if (section) crumbs.push('<li><span>' + escapeHtml(section) + '</span></li>');
  crumbs.push('<li><span class="is-current">' + title + '</span></li>');
  const railItems = others.map(function (item) {
    const href = lessonHref(item);
    if (!href) return '';
    const when = arabicDate(item.date);
    return '<li><a class="lesson-rail-item" href="' + escapeHtml(href) + '"><b>' + escapeHtml(item.title || href) + '</b>' +
      (when ? '<small>' + escapeHtml(when) + '</small>' : '') + '</a></li>';
  }).join('');
  return '<nav class="lesson-crumbs" id="lessonCrumbs" aria-label="مسار الدرس"><ol>' + crumbs.join('') + '</ol></nav>' +
    '<div class="lesson-layout">' +
    '<article class="lesson-main">' +
    '<h1 class="lesson-title" id="lessonTitle">' + title + '</h1>' +
    (metaLine ? '<p class="lesson-meta" id="lessonMeta">' + escapeHtml(metaLine) + '</p>' : '<p class="lesson-meta" id="lessonMeta" hidden></p>') +
    '<div class="lesson-player" id="lessonPlayer">' + lessonPlayerHtml(meta) + '</div>' +
    '<div class="lesson-path" id="lessonPath" hidden></div>' +
    (description ? '<p class="lesson-desc" id="lessonDesc">' + escapeHtml(description) + '</p>' : '<p class="lesson-desc" id="lessonDesc" hidden></p>') +
    '<div class="lesson-share" id="lessonShare" aria-label="مشاركة الدرس"></div>' +
    '<div class="lesson-nav" id="lessonNav" aria-label="المجلس السابق والتالي">' + steps + '</div>' +
    '<noscript>' + lessonLinksHtml(others, 'دروس أخرى') + '</noscript>' +
    '</article>' +
    '<aside class="lesson-rail" id="lessonRail" aria-labelledby="lessonRailTitle"><h2 id="lessonRailTitle">أحدث الدروس</h2>' +
    '<ol id="lessonRailList">' + railItems + '</ol></aside>' +
    '</div>';
}

/* درس غير موجود، أو تعذّر التحقق منه: تُقال الحال كما هي، بلا مشغل ولا ادّعاء. */
export function lessonProblemHtml(state) {
  const missing = state === 'missing';
  return '<article class="lesson-main"><h1 class="lesson-title" id="lessonTitle">' +
    (missing ? 'هذا الدرس غير موجود' : 'تعذر تحميل الدرس الآن') + '</h1>' +
    '<p class="lesson-note">' + (missing
      ? 'قد يكون الرابط قديمًا أو أن الدرس لم يُنشر بعد.'
      : 'لم نتمكن من قراءة بيانات المكتبة. تحقق من الاتصال ثم أعد المحاولة.') + '</p>' +
    '<p><a class="outline-action" href="/v3/library">تصفّح المكتبة</a> ' +
    '<a class="outline-action" href="/v3/lessons">فهرس كل الدروس</a></p></article>';
}

/*
 * الصفحة كلها: كتل الرئيسية تُحذف، والصفحة تُعلَن صفحة درس، وقسم الدرس يُفتح ويُملأ.
 * لا يلمس هذا شيئًا حين لا يكون في القالب قسم الدرس (قالب اختبار مثلًا).
 */
export function renderLessonPageHtml(html, meta, lessons, state) {
  let out = stripHomeBlocks(String(html || ''));
  out = setBodyClass(out, 'is-lesson-page');
  if (!LESSON_BODY.test(out)) return out;
  out = patchOpenTag(out, LESSON_SECTION, unhideTag);
  out = patchOpenTag(out, LESSON_BODY, unhideTag);
  out = patchOpenTag(out, LESSON_STATUS, hideTag);
  out = replaceInner(out, LESSON_STATUS, '');
  out = replaceInner(out, LESSON_BODY, meta ? lessonBodyHtml(meta, lessons) : lessonProblemHtml(state));
  return out;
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
  /* درس غير موجود أو مصدر متعطل: رأسه يقول ذلك ويُعلَّم noindex، فلا تُفهرس صفحة الرئيسية
     تحت رابط درس ولا يُزاحم العنوان دروسًا فيها مادة. */
  const headMeta = result.meta || { slug, title: result.state === 'missing' ? 'الدرس غير موجود' : 'تعذر تحميل الدرس' };
  /*
   * مصدر متعطل مؤقتًا (state=unknown): الصفحة ترد 503 وRetry-After بدل 200 بـnoindex.
   * الصفحة التي ترد 200 بـnoindex تُقرأ عند جوجل «موجودة لكن مستبعدة» وتُخرج من الفهرسة،
   * أما 503 فتُقرأ «تعذّر الآن» فتعيد جوجل الزيارة وتُبقي الرابط. لا يقع هذا إلا حين
   * يتعذر الحلّ من كل المصادر، وهو نادر بعد قراءة اللقطة.
   */
  const transient = result.state === 'unknown' && !result.meta;
  const withHead = injectLessonHead(html, headMeta, { noindex: mediaLess || !result.meta });
  /* المحتوى يُكتب هنا لا في المتصفح: الزاحف يرى عنوان الدرس ومشغّله، لا نص الرئيسية. */
  const withBody = renderLessonPageHtml(withHead, result.meta, result.lessons, result.state);
  const body = injectLessonIndexNav(withBody);
  const headers = pageHeaders();
  for (const [name, value] of Object.entries((options && options.securityHeaders) || {})) headers[name] = value;
  if (result.state === 'missing') headers['Cache-Control'] = 'public, max-age=60';
  if (transient) {
    headers['Retry-After'] = '300';
    headers['Cache-Control'] = 'no-store';
  }
  return new Response(request.method === 'HEAD' ? null : body, {
    status: transient ? 503 : result.state === 'missing' ? 404 : 200,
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
