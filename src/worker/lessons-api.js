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
import { hasPlayableMedia, lessonIndexSitemapEntries } from './lesson-index.js';

const LESSON_API_PATH = /^\/api\/lesson\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\/?$/;
const SEARCH_PATH = '/api/lessons/search';
const SEARCH_LIMIT_DEFAULT = 10;
const SEARCH_LIMIT_MAX = 25;
const HERO_IMAGE = SITE_ORIGIN + '/v3/hero-featured.jpg';
const HEALTH_PATH = '/api/lessons/health';

/*
 * اسم الشيخ الذي تنتسب إليه القناة والمحاضرات. لا يُستعمل إلا حين لا يذكر المصدر اسمًا،
 * ويُعلن في /api/lessons/health كمصدر الحالة لا كمعلومة مخفية.
 */
export const DEFAULT_SHEIKH = 'الدكتور خالد الحارس';

/*
 * كل قراءة من مصدر خارجي ترجع حالة صريحة مع البيانات، بدل [] صامتة: الخطأ في
 * إعداد Supabase أو رفض RLS أو انقطاع الشبكة كان يظهر كـ«المكتبة فاضية».
 */
const SOURCE_STATES = ['ok', 'empty', 'unconfigured', 'denied', 'missing', 'upstream', 'invalid', 'network', 'error'];
const loggedStates = new Set();

function describeError(error) {
  const message = String((error && error.message) || error || '').replace(/\s+/g, ' ').trim();
  return message.slice(0, 160);
}

export function classifySourceError(error) {
  const message = describeError(error);
  if (/HTTP 40[13]\b/.test(message)) return 'denied';
  if (/HTTP 404\b/.test(message)) return 'missing';
  if (/HTTP 5\d\d\b/.test(message)) return 'upstream';
  if (/not valid JSON|is invalid|is not configured/i.test(message)) return 'invalid';
  if (/abort|timeout|timed out|network|fetch failed|ENOTFOUND|ECONN|socket/i.test(message)) return 'network';
  return 'error';
}

/* سطر واحد في اللوج لكل حالة في كل isolate: لا يغرق اللوج ولا يخفي السبب. */
function reportSourceState(source, state, detail) {
  if (state === 'ok') return;
  const key = source + ':' + state + ':' + (detail || '');
  if (loggedStates.has(key)) return;
  if (loggedStates.size > 50) loggedStates.clear();
  loggedStates.add(key);
  try {
    console.warn('[haress] source ' + source + ' -> ' + state + (detail ? ': ' + detail : ''));
  } catch { /* اللوج ليس شرطًا لنجاح الطلب */ }
}

function sourceResult(source, state, detail, extra) {
  reportSourceState(source, state, detail);
  return { state: SOURCE_STATES.includes(state) ? state : 'error', detail: detail || '', ...(extra || {}) };
}

/*
 * صفحات ثابتة لها عنوانها ورابطها القانوني الخاص، لا التي تعيد التوجيه ولا التي يشير
 * رابطها القانوني إلى الرئيسية: كل رابط في الخريطة يجب أن يفتح صفحة قائمة بذاتها.
 * أُخرجت /v3/worship و/v3/questions و/v3/council و/v3/suggestions و/v3/sponsors
 * و/v3/members (رابطها القانوني هو الرئيسية)، وأُبدلت مسارات *.html بالمسارات النظيفة
 * التي تُخدم فعلًا (/v3/about لا /v3/about.html).
 */
const SITE_PAGES = [
  ['/v3/', 'daily', '1.0'],
  ['/v3/library', 'weekly', '0.9'],
  ['/v3/sections', 'weekly', '0.7'],
  ['/v3/lectures', 'weekly', '0.6'],
  ['/v3/greats', 'weekly', '0.6'],
  ['/v3/about', 'monthly', '0.4'],
  ['/v3/contact', 'monthly', '0.3'],
  ['/v3/terms', 'yearly', '0.2'],
  ['/v3/privacy', 'yearly', '0.2'],
  ['/v3/refund', 'yearly', '0.2'],
  ['/v3/subscription', 'monthly', '0.4']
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

/*
 * مدة يوتيوب بصيغة ISO 8601 (PT1H26M8S) إلى ثوانٍ. أي صيغة أخرى ترجع صفرًا،
 * ولا تُخمَّن مدة من العنوان.
 */
export function parseIsoDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value || '').trim());
  if (!match) return 0;
  const days = Number(match[1] || 0), hours = Number(match[2] || 0), minutes = Number(match[3] || 0), seconds = Number(match[4] || 0);
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : 0;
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
      sheikh: String(video.sheikh || DEFAULT_SHEIKH),
      number: Number(video.episode) > 0 ? Number(video.episode) : 0,
      date: video.published ? String(video.published) : '',
      durationSeconds: parseIsoDuration(video.duration),
      description: ''
    };
  });
}

async function readLectures(env, fetchImpl) {
  const raw = String((env && env.SUPABASE_URL) || '').replace(/[\uFEFF\u200B\s]/g, '').replace(/\/+$/, '');
  const key = String((env && (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY)) || '').trim();
  if (!raw || !key) {
    return sourceResult('lectures', 'unconfigured', 'SUPABASE_URL أو SUPABASE_ANON_KEY غير مضبوط', { rows: [] });
  }
  let origin;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/') {
      return sourceResult('lectures', 'invalid', 'SUPABASE_URL ليس أصل https صالحًا', { rows: [] });
    }
    origin = parsed.origin;
  } catch {
    return sourceResult('lectures', 'invalid', 'SUPABASE_URL غير قابل للقراءة', { rows: [] });
  }
  try {
    const response = await fetchImpl(origin + '/rest/v1/lectures?status=eq.published&select=id,title,description,starts_at,category,sheikh,recording_url,stream_url,content_type,duration_seconds&order=starts_at.desc.nullslast&limit=200', {
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000)
    });
    if (!response || !response.ok) {
      const state = response ? classifySourceError('HTTP ' + response.status) : 'network';
      return sourceResult('lectures', state, 'HTTP ' + (response ? response.status : 'بلا استجابة'), { rows: [] });
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) return sourceResult('lectures', 'invalid', 'الرد ليس قائمة محاضرات', { rows: [] });
    if (!rows.length) return sourceResult('lectures', 'empty', '', { rows: [] });
    return sourceResult('lectures', 'ok', '', { rows });
  } catch (error) {
    return sourceResult('lectures', classifySourceError(error), describeError(error), { rows: [] });
  }
}

/*
 * المكتبة: publicLibraryCatalog يعيد null حين ينقص إعداد التخزين، ويرفع الخطأ حين
 * يتعذر قراءة المانيفست. كلاهما كان ينتهي إلى [] بلا أثر؛ الآن لكل حالة اسمها وسببها.
 */
export async function readLibrary(request, env, fetchImpl) {
  let items = null;
  try {
    items = await publicLibraryCatalog(request, env, fetchImpl);
  } catch (error) {
    return sourceResult('library', classifySourceError(error), describeError(error), { items: [] });
  }
  if (!Array.isArray(items)) {
    return sourceResult('library', 'unconfigured', 'SUPABASE_URL أو SUPABASE_SERVICE_ROLE_KEY غير مضبوط', { items: [] });
  }
  if (!items.length) return sourceResult('library', 'empty', '', { items: [] });
  return sourceResult('library', 'ok', '', { items });
}

async function readYoutube(options) {
  if (!options || typeof options.loadYoutube !== 'function') {
    return sourceResult('youtube', 'unconfigured', 'قناة يوتيوب غير موصولة', { items: [], series: [] });
  }
  try {
    const result = await options.loadYoutube();
    const items = result && Array.isArray(result.items) ? result.items : [];
    const series = result && Array.isArray(result.series) ? result.series : [];
    if (!items.length) return sourceResult('youtube', 'empty', '', { items, series });
    return sourceResult('youtube', 'ok', '', { items, series });
  } catch (error) {
    return sourceResult('youtube', classifySourceError(error), describeError(error), { items: [], series: [] });
  }
}

/* عنصر مكتبة بشكله الموحّد. لا اسم شيخ ولا مدة هنا: المكتبة لا تعرضهما. */
export function fromLibraryItems(items) {
  return (Array.isArray(items) ? items : []).map(function (item) {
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
}

/* صف محاضرة بشكله الموحّد. اسم الشيخ من الصف، وإلا فالشيخ صاحب المنصة والقناة. */
export function fromLectureRows(rows) {
  return (Array.isArray(rows) ? rows : []).map(function (row) {
    return {
      id: row.id,
      title: row.title,
      description: row.description || '',
      kind: row.content_type === 'video' || row.content_type === 'audio' ? row.content_type : (row.recording_url || row.stream_url ? 'video' : 'document'),
      section: String(row.category || ''),
      series: '',
      sheikh: String(row.sheikh || DEFAULT_SHEIKH),
      number: 0,
      date: String(row.starts_at || ''),
      audioUrl: row.recording_url || row.stream_url || '',
      durationSeconds: Number(row.duration_seconds) || 0
    };
  });
}

/* كل درس منشور، من كل مصدر، بشكله الموحّد. ومعها حالة كل مصدر، لا [] صامتة. */
export async function lessonCatalog(request, env, fetchImpl, options) {
  const origin = new URL(request.url).origin;
  const archive = await loadArchiveLessons(env, origin);
  const [library, lectures, youtube] = await Promise.all([
    readLibrary(request, env, fetchImpl),
    readLectures(env, fetchImpl),
    readYoutube(options)
  ]);
  const fromLibrary = fromLibraryItems(library.items);
  const fromLectures = fromLectureRows(lectures.rows);
  const lessons = archive.lessons.concat(youtubeLessons(youtube.items, youtube.series), fromLibrary, fromLectures);
  const archiveState = archive && archive.state ? archive.state : 'unknown';
  reportSourceState('archive', archiveState === 'ok' ? 'ok' : 'error', archiveState);
  return {
    lessons,
    archiveState,
    sources: {
      archive: { state: archiveState, count: archive.lessons.length },
      library: { state: library.state, detail: library.detail, count: fromLibrary.length },
      lectures: { state: lectures.state, detail: lectures.detail, count: fromLectures.length },
      youtube: { state: youtube.state, detail: youtube.detail, count: youtube.items.length }
    }
  };
}

/*
 * صفحة تشخيص عامة: تجيب عن سؤال «ليه المكتبة فاضية؟» بدون أي سر وبدون أي محتوى خاص.
 * كل مصدر بحالته وسببه وعدده.
 */
async function healthRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  if (url.pathname !== HEALTH_PATH) return null;
  if (!['GET', 'HEAD'].includes(request.method)) return json(405, { error: 'طريقة الطلب غير مدعومة.' });
  let catalog;
  try {
    catalog = await lessonCatalog(request, env, fetchImpl, options);
  } catch (error) {
    return json(503, { ok: false, error: 'تعذر فحص المصادر الآن.', detail: describeError(error) });
  }
  const sources = catalog.sources;
  const healthy = ['archive', 'library', 'lectures', 'youtube'].every(function (name) {
    return ['ok', 'empty'].includes(sources[name].state);
  });
  const body = request.method === 'HEAD' ? null : JSON.stringify({
    ok: healthy,
    checkedAt: new Date().toISOString(),
    lessons: catalog.lessons.length,
    sources
  });
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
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
  if (result.meta.collection || result.meta.youtubeId) {
    try { catalog = await lessonCatalog(request, env, fetchImpl, options); } catch { catalog = { lessons: [] }; }
  }
  const payload = lessonPayload(result.meta, catalog.lessons);
  const entry = catalog.lessons.find(item => slugForItem(item) === slug && item.collection);
  const collection = result.meta.collection || (entry && entry.collection) || '';
  if (/^[a-z0-9_-]{1,64}$/.test(collection)) payload.lesson.seriesTag = 'haress_series_' + collection;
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
  const offsetValue = Number(url.searchParams.get('offset'));
  const offset = Number.isSafeInteger(offsetValue) && offsetValue > 0 ? offsetValue : 0;
  const format = url.searchParams.get('format') || '';
  const person = normalizeText((url.searchParams.get('person') || '').slice(0, 200));
  const topics = normalizeText((url.searchParams.get('topic') || '').slice(0, 100)).split(/\s+/).filter(Boolean);
  const days = Number(url.searchParams.get('days'));
  const now = Date.now();
  const people = new Set();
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
    if (item.sheikh) people.add(String(item.sheikh));
    if (format && item.kind !== format) return;
    if (person && normalizeText(item.sheikh) !== person) return;
    const subject = normalizeText([item.title, item.series, item.section].join(' '));
    if (topics.length && !topics.some(topic => subject.includes(topic))) return;
    if (days === 7 || days === 30) {
      const date = Date.parse(item.date);
      if (!Number.isFinite(date) || date > now || now - date > days * 86400000) return;
    }
    scored.push({ score, item, slug });
  });
  scored.sort(function (a, b) {
    return b.score - a.score || String(b.item.date || '').localeCompare(String(a.item.date || ''));
  });
  const results = scored.slice(offset, offset + limit).map(function (entry) {
    const summary = summarize(entry.item);
    summary.score = entry.score;
    return summary;
  });
  const body = request.method === 'HEAD' ? null : JSON.stringify({ query, count: results.length, total: scored.length, results, people: [...people].sort((a, b) => a.localeCompare(b, 'ar')) });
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

/* قاعدة الوسائط واحدة للفهرس وخريطة الموقع، وتعريفها في lesson-index.js. */
export { hasPlayableMedia };

/* خريطة الموقع: الصفحات الثابتة ثم كل درس له صفحة ووسائط. تُبنى من نفس البيانات التي تُبنى منها الصفحات. */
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
  /* صفحات فهرس الدروس: كل صفحة درس تُزحف من رابط داخلي، والخريطة تعلن صفحات الفهرس نفسها. */
  lessonIndexSitemapEntries(lessons.filter(hasPlayableMedia).length).forEach(function (page) {
    lines.push('  <url><loc>' + escapeXml(SITE_ORIGIN + page[0]) + '</loc><changefreq>' + page[1] + '</changefreq><priority>' + page[2] + '</priority></url>');
  });
  const seen = {};
  let skippedNoMedia = 0;
  lessons.forEach(function (item) {
    const slug = slugForItem(item);
    if (!slug || seen[slug]) return;
    if (!hasPlayableMedia(item)) { skippedNoMedia += 1; return; }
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
      'X-Content-Type-Options': 'nosniff',
      'X-Sitemap-Skipped-No-Media': String(skippedNoMedia)
    }
  });
}

export async function lessonsApiRoute(request, env, fetchImpl, options) {
  const lesson = await lessonRoute(request, env, fetchImpl, options);
  if (lesson) return lesson;
  const health = await healthRoute(request, env, fetchImpl, options);
  if (health) return health;
  return searchRoute(request, env, fetchImpl, options);
}
