'use strict';

/**
 * فيد الريلز: أحدث فيديوهات قناة الشيخ من YouTube Data API v3.
 *
 * - المصدر: قائمة مرفوعات القناة (playlistItems، وحدة حصة واحدة لكل ٥٠ فيديو) ثم المدد
 *   من videos?part=contentDetails (وحدة واحدة لكل ٥٠ معرّف).
 * - الكاش: ردّ كامل لكل (عدد، رمز صفحة) في كاش الحافة لمدة ٨ ساعات، فلا تُدفع الحصة
 *   إلا مرة واحدة كل ٨ ساعات لكل صفحة. الحد المجاني ١٠٠٠٠ وحدة يوميًا، والفيد هنا
 *   يستهلك وحدتين أو ثلاثًا في كل تعبئة كاش.
 * - المفتاح من متغيّر البيئة YOUTUBE_API_KEY وحده، ولا يُعاد ولا يُسجَّل ولا يظهر في أي ردّ.
 * - بلا مفتاح، أو لو فشل يوتيوب، الردّ ok:false مع سبب واضح والصفحة تعتذر بلطف.
 */

export const REELS_PATH = '/api/reels';
export const REELS_TTL_SECONDS = 8 * 60 * 60;
export const REELS_DEFAULT_LIMIT = 24;
export const REELS_MAX_LIMIT = 50;
/* سقف صفحات لكل ردّ: صفحة يوتيوب واحدة = ٥٠ فيديو، فنطلب صفحة واحدة ونقتطع منها. */
const PAGE_SIZE = 50;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const PAGE_TOKEN = /^[A-Za-z0-9_-]{1,100}$/;
const BAD_TITLES = /^(Private|Deleted) video$/i;

function isoDurationSeconds(value) {
  const match = /^P(-)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value || ''));
  if (!match || match[1]) return 0;
  const days = Number(match[2] || 0);
  const hours = Number(match[3] || 0);
  const minutes = Number(match[4] || 0);
  const seconds = Number(match[5] || 0);
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : 0;
}

/* صورة واحدة فقط من نطاق يوتيوب، وإلا صورة القناة القياسية بالمعرّف. */
export function reelThumbnail(snippet, id) {
  const thumbs = (snippet && snippet.thumbnails) || {};
  const order = ['maxres', 'standard', 'high', 'medium', 'default'];
  for (const name of order) {
    const url = thumbs[name] && typeof thumbs[name].url === 'string' ? thumbs[name].url : '';
    if (!/^https:\/\//i.test(url)) continue;
    try {
      const parsed = new URL(url);
      if (/(^|\.)(ytimg\.com|ggpht\.com|googleusercontent\.com)$/i.test(parsed.hostname)) return parsed.href;
    } catch { /* next size */ }
  }
  return 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
}

/* صفوف playlistItems إلى ريلز صالحة: معرّف ١١ حرفًا، عنوان حقيقي، وتاريخ نشر. */
export function parseReelsItems(json) {
  const items = [];
  const rows = json && Array.isArray(json.items) ? json.items : [];
  for (const row of rows) {
    const snippet = row && row.snippet ? row.snippet : {};
    const id = snippet.resourceId && snippet.resourceId.videoId;
    const title = typeof snippet.title === 'string' ? snippet.title.replace(/\s+/g, ' ').trim() : '';
    if (!YOUTUBE_ID.test(String(id || '')) || !title || BAD_TITLES.test(title)) continue;
    if (snippet.liveBroadcastContent === 'upcoming') continue;
    items.push({
      id,
      title: title.slice(0, 300),
      published: typeof snippet.publishedAt === 'string' ? snippet.publishedAt : '',
      thumbnail: reelThumbnail(snippet, id)
    });
  }
  return items;
}

function parseLimit(raw) {
  const value = Math.floor(Number(raw));
  if (!Number.isFinite(value) || value <= 0) return REELS_DEFAULT_LIMIT;
  return Math.min(value, REELS_MAX_LIMIT);
}

function pageTokenOf(raw) {
  const token = String(raw || '');
  return PAGE_TOKEN.test(token) ? token : '';
}

async function fetchPlaylistPage(key, pageToken, channelId, fetchImpl) {
  const api = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  api.searchParams.set('part', 'snippet,contentDetails');
  api.searchParams.set('maxResults', String(PAGE_SIZE));
  api.searchParams.set('playlistId', 'UU' + String(channelId).slice(2));
  if (pageToken) api.searchParams.set('pageToken', pageToken);
  api.searchParams.set('key', key);
  const res = await fetchImpl(api.href, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
  if (!res || !res.ok) return null;
  const json = await res.json();
  const items = parseReelsItems(json);
  if (!items.length) return null;
  const next = pageTokenOf(json && json.nextPageToken);
  return { items, nextPageToken: next };
}

/* المدد الحقيقية: playlistItems لا تحملها، فنسأل videos دفعة واحدة لكل ٥٠ معرّفًا. */
async function fetchDurations(key, ids, fetchImpl) {
  const list = Array.from(new Set((Array.isArray(ids) ? ids : []).filter((id) => YOUTUBE_ID.test(String(id || '')))));
  const out = {};
  if (!list.length) return out;
  const api = new URL('https://www.googleapis.com/youtube/v3/videos');
  api.searchParams.set('part', 'contentDetails');
  api.searchParams.set('id', list.slice(0, PAGE_SIZE).join(','));
  api.searchParams.set('maxResults', String(PAGE_SIZE));
  api.searchParams.set('key', key);
  try {
    const res = await fetchImpl(api.href, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    if (!res || !res.ok) return out;
    const json = await res.json();
    for (const row of (json && Array.isArray(json.items) ? json.items : [])) {
      const id = row && row.id;
      const seconds = isoDurationSeconds(row && row.contentDetails && row.contentDetails.duration);
      if (YOUTUBE_ID.test(String(id || '')) && seconds > 0) out[id] = seconds;
    }
  } catch { /* الريل يظهر بلا مدة، ولا يتعطّل الفيد */ }
  return out;
}

function jsonResponse(status, body, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

/* الردّ الكامل لصفحة واحدة من الفيد، مع الكاش على الحافة. */
export async function reelsRoute(request, env, fetchImpl, options) {
  const url = new URL(request.url);
  if (url.pathname !== REELS_PATH) return null;
  const base = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { error: 'method' }, { ...base, Allow: 'GET, HEAD' });
  }

  const limit = parseLimit(url.searchParams.get('limit'));
  const pageToken = pageTokenOf(url.searchParams.get('page'));
  const channelId = String((options && options.channelId) || '').trim();
  const key = env && typeof env.YOUTUBE_API_KEY === 'string' ? env.YOUTUBE_API_KEY.trim() : '';

  const unavailable = (reason) => jsonResponse(200, {
    ok: false,
    error: reason,
    channelId,
    count: 0,
    items: [],
    nextPageToken: ''
  }, { ...base, 'Cache-Control': 'no-store' });

  if (!key) return unavailable('youtube_api_unavailable');
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId)) return unavailable('channel_unavailable');

  const cacheStore = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  /* رقم في المفتاح: تغيير شكل الردّ يبطّل المخزّن عند أول طلب بعد النشر. */
  const cacheKey = new Request('https://cache.haress.invalid/api/reels/v1/' + limit + '/' + (pageToken || 'first'));
  if (cacheStore) {
    try { const hit = await cacheStore.match(cacheKey); if (hit) return hit; } catch { /* ignore */ }
  }

  let page;
  try {
    page = await fetchPlaylistPage(key, pageToken, channelId, fetchImpl);
  } catch {
    page = null;
  }
  if (!page) return unavailable('youtube_unavailable');

  const items = page.items.slice(0, limit);
  const durations = await fetchDurations(key, items.map((item) => item.id), fetchImpl);
  const body = {
    ok: true,
    channelId,
    source: 'api',
    count: items.length,
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      published: item.published,
      thumbnail: item.thumbnail,
      durationSeconds: durations[item.id] || 0,
      url: 'https://www.youtube.com/watch?v=' + item.id,
      lesson: '/v3/lesson/youtube-' + item.id
    })),
    nextPageToken: page.nextPageToken,
    generatedAt: new Date().toISOString(),
    cacheTtlSeconds: REELS_TTL_SECONDS
  };
  const response = jsonResponse(200, body, {
    ...base,
    'Cache-Control': 'public, max-age=' + REELS_TTL_SECONDS
  });
  if (cacheStore) {
    try { await cacheStore.put(cacheKey, response.clone()); } catch { /* ignore */ }
  }
  return response;
}
