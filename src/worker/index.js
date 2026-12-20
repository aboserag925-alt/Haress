'use strict';

/**
 * Haress Cloudflare Worker.
 *
 * المسارات:
 * - مسارات المحاضرات وإدارة الاقتراحات وموافقات الذكاء الاصطناعي المحددة: تُوجّه
 *   إلى Supabase Edge Functions في Preview مع تمرير مفتاح publishable القادم من العميل فقط.
 *   يُفرض نطاق مشروع الاختبار المعتمد ولا يُقبل عنوان الإنتاج.
 * - بقية /api/*: تُخدم داخليًا أو تُرفض بـ 404 عربي؛ لا يوجد تمرير عام إلى خدمة أخرى.
 * - المسارات الأخرى: تُخدم من الأصول الثابتة (دليل ./app) عبر ربط ASSETS.
 *
 * لا يحقن العامل مفاتيح خدمة ولا يسجل مفاتيح publishable أو رموز الجلسات.
 */

const API_PATH_PREFIX = '/api/';

// رؤوس يتم تجاوزها عند التحويل (hend-by-hop ورؤوس Cloudflare الخاصة)
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'cf-connecting-ip',
  'cf-ray',
  'cf-visitor',
  'cf-ipcountry',
  'cf-worker',
  'x-client-ip',
  'x-proxy-secret'
]);

// Each section of the v3 site has its own shareable address. They all serve the same page; the page
// reads the path and opens the matching view (app/v3/routes.js keeps the list in step with this one).
const V3_VIEW_PATH = /^\/v3\/(?:worship(?:\/(?:qibla|adhkar))?|library(?:\/hadith(?:\/bukhari)?)?|sections|questions(?:\/answered)?|council|account|suggestions|sponsors|greats|lectures|members)\/?$/;
// /reels عنوان قصير لفيد الريلز؛ الصفحة نفسها /v3/reels ويخدمها Assets مثل بقية صفحات /v3.
const REELS_PAGE_PATH = /^\/reels\/?$/;
const STATIC_FONT_PATH = /\.(?:woff2?|ttf|otf)$/i;
const SHARED_ROOT_SCRIPTS = new Set(['/auth-client.js', '/runtime-config.js', '/supabase-config.js', '/turnstile-config.js', '/onesignal-config.js']);
const STATIC_IMAGE_PATH = /\.(?:avif|webp|jpe?g|png|gif|svg|ico)$/i;

// Keep this policy identical to server/security-headers.js (a parity test enforces it).
// Neither scripts nor styles allow 'unsafe-inline': the pages carry no inline <script>, no inline
// <style> and no onclick="" handler. Inline code lives in the page's own .js/.css file, and clicks
// go through data-csp-* attributes handled by app/csp-actions.js. A new inline script or style
// attribute will be blocked by the browser, so add it as a file instead.
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://static.cloudflareinsights.com https://cdn.onesignal.com https://api.onesignal.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com https://cloudflareinsights.com https://onesignal.com https://api.onesignal.com; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=()'
};

function apiPathFrom(urlPathname) {
  if (typeof urlPathname !== 'string') return null;
  if (!urlPathname.startsWith(API_PATH_PREFIX)) return null;
  return urlPathname;
}

export function isSecureBackendUrl(value) {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  try {
    const parsed = new URL(value);
    // Backend configuration must be an origin only: never embed credentials,
    // path prefixes, query parameters, or fragments in a trusted proxy target.
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return false;
    if (parsed.protocol === 'https:') return true;
    // http مسموح فقط لـ localhost في بيئة التطوير المحلية.
    if (parsed.protocol === 'http:' && parsed.hostname === 'localhost') return true;
    return false;
  } catch {
    return false;
  }
}

function copyHeaders(source) {
  const headers = new Headers();
  for (const [key, value] of source.entries()) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    headers.set(key, value);
  }
  return headers;
}

function supabaseFunctionRoute(pathname) {
  if (pathname === '/api/lectures') return { name: 'lectures-admin', path: '/lectures' };
  if (/^\/api\/lectures\/[0-9a-f-]{36}$/i.test(pathname)) return { name: 'lectures-admin', path: pathname.slice(4) };
  if (pathname === '/api/admin/session') return { name: 'lectures-admin', path: '/admin/session' };
  if (pathname === '/api/admin/lectures') return { name: 'lectures-admin', path: '/admin/lectures' };
  if (pathname === '/api/suggestions') return { name: 'submit-suggestion', path: '' };
  if (pathname === '/api/admin/suggestions') return { name: 'admin-operations', path: '/admin/suggestions' };
  if (/^\/api\/admin\/suggestions\/[0-9a-f-]{36}$/i.test(pathname)) return { name: 'admin-operations', path: pathname.slice(4) };
  if (/^\/api\/admin\/ai\/tasks\/[0-9a-f-]{36}\/approval$/i.test(pathname)) return { name: 'admin-operations', path: pathname.slice(4) };
  return null;
}

async function proxyToSupabaseFunction(request, env, fetchImpl) {
  if (!env || !['preview', 'production'].includes(env.DEPLOYMENT_ENV)) return null;
  const requestUrl = new URL(request.url);
  const functionRoute = supabaseFunctionRoute(requestUrl.pathname);
  if (!functionRoute) return null;
  // Production exposes only public suggestion submission through this Edge Function.
  // Other production API routes retain their existing backend and authorization boundaries.
  if (env.DEPLOYMENT_ENV === 'production' && requestUrl.pathname !== '/api/suggestions') return null;

  const supabaseUrl = typeof env.SUPABASE_URL === 'string' ? env.SUPABASE_URL.trim() : '';
  const publishableKey = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || request.headers.get('apikey') || '').trim();
  const approvedProjects = {
    preview: 'bevyztwoijjzfngutnys.supabase.co',
    production: 'uzepglfimareggswjzlf.supabase.co'
  };
  let approvedProject = false;
  try {
    const expectedHost = approvedProjects[env.DEPLOYMENT_ENV];
    approvedProject = Boolean(expectedHost) && new URL(supabaseUrl).hostname === expectedHost;
  } catch {
    approvedProject = false;
  }
  if (!isSecureBackendUrl(supabaseUrl) || (request.method !== 'OPTIONS' && !publishableKey) || !approvedProject) {
    return new Response(JSON.stringify({ error: 'إعداد خدمة Supabase غير مكتمل أو لا يطابق مشروع البيئة المعتمد.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    });
  }

  const targetUrl = new URL('/functions/v1/' + functionRoute.name + functionRoute.path, supabaseUrl);
  targetUrl.search = requestUrl.search;
  const headers = copyHeaders(request.headers);
  if (request.method !== 'OPTIONS' && publishableKey) headers.set('apikey', publishableKey);

  try {
    const response = await fetchImpl(targetUrl.href, {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal
    });
    const outHeaders = {};
    for (const [key, value] of response.headers.entries()) {
      if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
      outHeaders[key] = value;
    }
    outHeaders['Cache-Control'] = 'no-store';
    outHeaders['X-Content-Type-Options'] = 'nosniff';
    const proxiedResponse = new Response(response.body, { status: response.status, statusText: response.statusText, headers: outHeaders });
    return withPublicGetCache(request, proxiedResponse, requestUrl.pathname);
  } catch (error) {
    // Supabase Edge Functions unreachable from the Worker: answer with the failure, never defer.
    console.error('worker supabase function failure:', (error && error.message) || error);
    return new Response(JSON.stringify({ error: 'تعذر الاتصال بخدمة Supabase.' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    });
  }
}

function withPublicGetCache(request, response, pathname) {
  if (!['/api/lectures', '/api/library'].includes(pathname)) return response;
  const headers = new Headers(response.headers);
  const isPublicGet = request.method === 'GET' && !request.headers.has('authorization') &&
    !request.headers.has('cookie') && response.ok;
  headers.set('Cache-Control', isPublicGet ? 'public, max-age=120, s-maxage=120' : 'no-store');
  if (headers.get('Vary') !== '*') {
    const vary = headers.get('Vary');
    headers.set('Vary', [vary, 'Authorization', 'Cookie'].filter(Boolean).join(', '));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Only explicitly public, static representations participate in negotiation.
function prefersMarkdown(accept) {
  const qualities = new Map();
  for (const part of (accept || '').toLowerCase().split(',')) {
    const [type, ...params] = part.trim().split(';');
    const qparam = params.map(p => p.trim()).find(p => p.startsWith('q='));
    const q = qparam ? Number(qparam.slice(2)) : 1;
    if (type && Number.isFinite(q) && q >= 0 && q <= 1) qualities.set(type, q);
  }
  const markdown = qualities.get('text/markdown') || 0;
  const html = qualities.get('text/html') ?? qualities.get('text/*') ?? qualities.get('*/*') ?? 0;
  return markdown > 0 && markdown >= html;
}

async function publicDiscovery(request, env) {
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method) || !env?.ASSETS?.fetch) return null;
  const representations = {
    '/robots.txt': 'text/plain; charset=utf-8',
    '/sitemap.xml': 'application/xml; charset=utf-8',
    '/.well-known/api-catalog': 'application/linkset+json; charset=utf-8',
    '/openapi.json': 'application/vnd.oai.openapi+json; charset=utf-8',
    '/docs/api.md': 'text/markdown; charset=utf-8',
    '/index.md': 'text/markdown; charset=utf-8'
  };
  const home = url.pathname === '/' || url.pathname === '/index.html';
  const privateRequest = request.headers.has('authorization') || request.headers.has('cookie') || Boolean(url.search);
  const markdown = home && !privateRequest && prefersMarkdown(request.headers.get('accept'));
  const type = markdown ? 'text/markdown; charset=utf-8' : representations[url.pathname];
  if (!type) return null;
  const assetUrl = new URL(markdown ? '/index.md' : url.pathname, url.origin);
  const response = await env.ASSETS.fetch(new Request(assetUrl, {method: request.method}));
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  if (response.ok) headers.set('Content-Type', type);
  headers.set('Vary', 'Accept, Authorization, Cookie');
  headers.set('Cache-Control', privateRequest ? 'no-store' : 'public, max-age=60');
  return new Response(request.method === 'HEAD' ? null : response.body, {status:response.status, headers});
}


// Live status for the sheikh's YouTube channel (@Khaled_Najm). Public page read only.
const LIVE_CHANNEL_ID = 'UCV5OsYvO1DU44VcmhYSIe7w';
export function parseLiveStatus(html) {
  const text = String(html || '');
  const canonical = text.match(/rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/);
  const live = /"isLiveNow":true/.test(text);
  if (live && canonical) return { state: 'live', videoId: canonical[1] };
  // Newer YouTube layout: no isLiveNow/canonical, the current video is in currentVideoEndpoint.
  const current = text.match(/"currentVideoEndpoint":\{[^}]*?"url":"\/watch\?v=([A-Za-z0-9_-]{11})"/);
  if (current && /"isLive":true/.test(text) && !/"isUpcoming":true/.test(text) && !/"status":"LIVE_STREAM_OFFLINE"/.test(text)) {
    return { state: 'live', videoId: current[1] };
  }
  if (/"isLiveNow":false/.test(text) || /"isLive":true/.test(text) || canonical) return { state: 'offline' };
  return { state: 'unknown' };
}
// Live broadcast title and viewer count from YouTube Data API v3 (videos?part=liveStreamingDetails,snippet,
// 1 quota unit per call). Cached for a minute per video so page polls do not burn quota. Without the key,
// or when the call fails, the route answers exactly as before with the scraped state only.
const LIVE_DETAILS_TTL_MS = 60000;
const liveDetailsCache = new Map();
export function parseLiveDetails(json) {
  const item = json && Array.isArray(json.items) ? json.items[0] : null;
  if (!item) return null;
  const snippet = item.snippet || {};
  const live = item.liveStreamingDetails || {};
  const viewers = Number(live.concurrentViewers);
  return {
    title: typeof snippet.title === 'string' ? snippet.title.slice(0, 200) : '',
    viewers: Number.isFinite(viewers) ? viewers : null,
    startedAt: typeof live.actualStartTime === 'string' ? live.actualStartTime : null
  };
}
async function fetchLiveDetails(videoId, key, fetchImpl, now = Date.now()) {
  const cached = liveDetailsCache.get(videoId);
  if (cached && cached.expiresAt > now) return cached.value;
  const endpoint = 'https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet'
    + '&id=' + encodeURIComponent(videoId) + '&key=' + encodeURIComponent(key);
  const res = await fetchImpl(endpoint, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error('youtube ' + res.status);
  const value = parseLiveDetails(await res.json());
  liveDetailsCache.set(videoId, { value, expiresAt: now + LIVE_DETAILS_TTL_MS });
  if (liveDetailsCache.size > 20) {
    for (const [id, entry] of liveDetailsCache) if (entry.expiresAt <= now) liveDetailsCache.delete(id);
  }
  return value;
}
export function clearLiveDetailsCache() { liveDetailsCache.clear(); }
async function liveStatusRoute(request, fetchImpl, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/live-status') return null;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=30',
    'X-Content-Type-Options': 'nosniff'
  };
  if (request.method !== 'GET') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers });
  let body = { state: 'unknown' };
  try {
    const res = await fetchImpl(`https://www.youtube.com/channel/${LIVE_CHANNEL_ID}/live`, {
      headers: { 'Accept-Language': 'en', 'User-Agent': 'Mozilla/5.0 (compatible; HaressLiveCheck/1.0)' },
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) body = parseLiveStatus(await res.text());
  } catch { /* unknown */ }
  const key = env && typeof env.YOUTUBE_API_KEY === 'string' ? env.YOUTUBE_API_KEY.trim() : '';
  if (key && body.state === 'live' && body.videoId) {
    try {
      const details = await fetchLiveDetails(body.videoId, key, fetchImpl);
      if (details) body = { ...body, ...details };
    } catch { /* keep the scraped answer */ }
  }
  return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, checkedAt: new Date().toISOString(), ...body }), { status: 200, headers });
}

// Latest videos of the sheikh's YouTube channel from its public Atom feed (no API key, no quota).
// Links and thumbnails only; no video files are copied or hosted.
function decodeXml(value) {
  return String(value || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
}
export function parseYouTubeFeed(xml) {
  const items = [];
  const entries = String(xml || '').match(/<entry>[\s\S]*?<\/entry>/g) || [];
  for (const entry of entries) {
    const id = (entry.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/) || [])[1];
    const title = decodeXml((entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).trim();
    const published = (entry.match(/<published>([^<]+)<\/published>/) || [])[1] || '';
    if (!id || !title) continue;
    items.push({ id, title, published, url: `https://www.youtube.com/watch?v=${id}` });
  }
  return items;
}
// Optional: with the YOUTUBE_API_KEY secret set, list up to 50 uploads per page from the channel's
// uploads playlist (YouTube Data API v3, playlistItems, 1 quota unit per call). The key is only read
// from the env var, sent to googleapis.com, and never returned or logged. Any failure falls back to the feed.
export function parseYouTubeApiItems(json) {
  const items = [];
  const rows = json && Array.isArray(json.items) ? json.items : [];
  for (const row of rows) {
    const sn = row && row.snippet;
    const id = sn && sn.resourceId && sn.resourceId.videoId;
    const title = sn && typeof sn.title === 'string' ? sn.title.trim() : '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id || '') || !title || /^(Private|Deleted) video$/i.test(title)) continue;
    const details = row && row.contentDetails;
    const duration = details && typeof details.duration === 'string' ? details.duration : '';
    items.push({ id, title, published: sn.publishedAt || '', duration, url: `https://www.youtube.com/watch?v=${id}` });
  }
  return items;
}
async function youtubeApiList(env, fetchImpl, pageToken) {
  const key = env && typeof env.YOUTUBE_API_KEY === 'string' ? env.YOUTUBE_API_KEY.trim() : '';
  if (!key) return null;
  const api = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  api.searchParams.set('part', 'snippet,contentDetails');
  api.searchParams.set('maxResults', '50');
  api.searchParams.set('playlistId', 'UU' + LIVE_CHANNEL_ID.slice(2));
  if (/^[A-Za-z0-9_-]{1,100}$/.test(pageToken || '')) api.searchParams.set('pageToken', pageToken);
  api.searchParams.set('key', key);
  try {
    const res = await fetchImpl(api.href, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const json = await res.json();
    const items = parseYouTubeApiItems(json);
    if (!items.length) return null;
    const next = typeof json.nextPageToken === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(json.nextPageToken) ? json.nextPageToken : '';
    return { items, nextPageToken: next };
  } catch { return null; }
}
// Real video lengths. The uploads playlist only carries publish details, never a duration, so the
// archive asks the videos endpoint for contentDetails in batches of 50 ids (1 quota unit each).
// 783 videos = 16 extra calls on a cold cache; the merged archive is then cached at the edge for 6
// hours, so the cost is paid once per cache fill, not per visitor. A missing length only hides the
// badge on that card; it never blocks the shelf.
export function parseIsoDuration(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value || ''));
  if (!match) return 0;
  const days = Number(match[1] || 0), hours = Number(match[2] || 0), minutes = Number(match[3] || 0), seconds = Number(match[4] || 0);
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : 0;
}

async function youtubeDurations(env, fetchImpl, ids) {
  const key = env && typeof env.YOUTUBE_API_KEY === 'string' ? env.YOUTUBE_API_KEY.trim() : '';
  const list = Array.from(new Set((Array.isArray(ids) ? ids : []).filter((id) => /^[A-Za-z0-9_-]{11}$/.test(String(id || '')))));
  const out = {};
  if (!key || !list.length) return out;
  for (let i = 0; i < list.length; i += 50) {
    const api = new URL('https://www.googleapis.com/youtube/v3/videos');
    api.searchParams.set('part', 'contentDetails');
    api.searchParams.set('id', list.slice(i, i + 50).join(','));
    api.searchParams.set('maxResults', '50');
    api.searchParams.set('key', key);
    try {
      const res = await fetchImpl(api.href, { signal: AbortSignal.timeout(5000) });
      if (!res || !res.ok) continue;
      const json = await res.json();
      for (const row of (json && Array.isArray(json.items) ? json.items : [])) {
        const id = row && row.id;
        const seconds = parseIsoDuration(row && row.contentDetails && row.contentDetails.duration);
        if (/^[A-Za-z0-9_-]{11}$/.test(String(id || '')) && seconds > 0) out[id] = seconds;
      }
    } catch { /* the shelf still works without lengths */ }
  }
  return out;
}

async function youtubeVideosRoute(request, fetchImpl, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/youtube-videos') return null;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers });
  let items = [];
  let ok = false;
  const viaApi = await youtubeApiList(env, fetchImpl, url.searchParams.get('page'));
  if (viaApi) {
    const lengths = await youtubeDurations(env, fetchImpl, viaApi.items.map((v) => v.id));
    const items = viaApi.items.map((v) => ({ ...v, durationSeconds: lengths[v.id] || 0 }));
    return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok: true, source: 'api', items, nextPageToken: viaApi.nextPageToken }), { status: 200, headers });
  }
  try {
    const res = await fetchImpl(`https://www.youtube.com/feeds/videos.xml?channel_id=${LIVE_CHANNEL_ID}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HaressVideoList/1.0)' },
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) { items = parseYouTubeFeed(await res.text()).slice(0, 15); ok = true; }
  } catch { /* leave empty */ }
  return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok, items }), { status: 200, headers: ok ? headers : { ...headers, 'Cache-Control': 'no-store' } });
}


// نفس قائمة فيديوهات القناة التي تعرضها المكتبة، لمن يحتاجها داخل العامل (واجهة الدروس وخريطة الموقع).
async function youtubeItemsForApi(env, fetchImpl) {
  try {
    const response = await youtubeArchiveRoute(new Request('https://internal.invalid/api/youtube-archive'), fetchImpl, env);
    if (!response || !response.ok) return { items: [], series: [] };
    const body = await response.json();
    return {
      items: Array.isArray(body.items) ? body.items : [],
      series: Array.isArray(body.series) ? body.series : []
    };
  } catch {
    return { items: [], series: [] };
  }
}

// Full archive of the channel's uploads (every page of the uploads playlist, 1 quota unit per 50 videos),
// grouped into series by title. Needs the YOUTUBE_API_KEY secret; without it the route says so plainly
// and returns no videos. The merged list is cached at the edge for 6 hours.
const ARCHIVE_TTL = 6 * 60 * 60;
async function youtubeArchiveRoute(request, fetchImpl, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/youtube-archive') return null;
  const base = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers: base });
  const cacheStore = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  // نسخة في مفتاح الكاش: رفع الرقم بيبطّل الردّ القديم المخزّن عند أول طلب بعد النشر،
  // فالتغيير في شكل الأرشيف (زي المدد) بيبان على طول بدل ما يستنى ست ساعات.
  const cacheKey = new Request('https://cache.haress.invalid/api/youtube-archive/v2');
  if (cacheStore) {
    try { const hit = await cacheStore.match(cacheKey); if (hit) return hit; } catch { /* ignore */ }
  }
  const all = [];
  let page = '';
  for (let i = 0; i < 40; i++) {
    const res = await youtubeApiList(env, fetchImpl, page);
    if (!res) {
      if (!all.length) return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok: false, error: 'youtube_api_unavailable', items: [], series: [] }), { status: 200, headers: { ...base, 'Cache-Control': 'no-store' } });
      break;
    }
    all.push(...res.items);
    page = res.nextPageToken;
    if (!page) break;
  }
  const seen = new Set();
  const unique = all.filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)));
  const grouped = groupArchive(unique);
  const lengths = await youtubeDurations(env, fetchImpl, grouped.items.map((v) => v.id));
  const body = JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok: true, source: 'api', total: grouped.items.length, series: grouped.series, items: grouped.items.map(({ id, title, published, duration, series, episode }) => ({ id, title, published, duration: duration || '', durationSeconds: lengths[id] || 0, series, episode, url: `https://www.youtube.com/watch?v=${id}` })) });
  const response = new Response(body, { status: 200, headers: { ...base, 'Cache-Control': `public, max-age=${ARCHIVE_TTL}` } });
  if (cacheStore) { try { await cacheStore.put(cacheKey, response.clone()); } catch { /* ignore */ } }
  return response;
}

// Link-only list of books (documents) and audio posts from a public Telegram channel.
// Reads the public web preview (t.me/s/<channel>); no files are copied or hosted.
const TELEGRAM_LIBRARY_CHANNEL = 'horaseosona'; // recordings channel given by the owner on Dec 1 (public, verified)
function decodeTelegramText(value) {
  return String(value || '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ').trim().slice(0, 200);
}
// اسم واحد للشيخ في قائمة التسجيلات: صيغ القناة والاسم الثلاث كانت تظهر للزائر كأنها
// ثلاث جهات، والصيغة الناقصة «إستراحة اهل الأثر» فيها خطأ في همزتي «استراحة» و«أهل».
const AUDIO_AUTHOR_NAME = 'د. خالد الحارس';
function normalizeAudioAuthor(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (/خالد|الحارس|حارس\s*السن|استراحة|إستراحة|اهل\s*الأثر|أهل\s*الأثر/.test(text)) return AUDIO_AUTHOR_NAME;
  return text;
}
// «مجلس قراءة صحيح مسلم 40» و«(9)» و«برقم 55» و«رقم ٦١» كلها الشيء نفسه: صيغة واحدة برقم عربي هندي.
function normalizeAudioTitle(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return text;
  if (/^تسجيل صوتي/.test(text)) return text; // عنوان مولّد للمنشور بلا اسم، لا يُعاد تشكيله
  const match = text.match(/^(.+?)[\s(]*(?:برقم|رقم|جلسة\s*رقم)?[\s(]*([0-9\u0660-\u0669]{1,3})[)\]]?$/);
  if (!match) return text;
  const base = match[1].replace(/[\s(]+$/, '').trim();
  if (!base || /^[0-9\u0660-\u0669]+$/.test(base)) return text;
  const digits = String(match[2]).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
  return base + ' — ' + digits;
}

export function parseTelegramLibrary(html, channel = TELEGRAM_LIBRARY_CHANNEL) {
  const items = [];
  const posts = String(html || '').split('tgme_widget_message_wrap').slice(1);
  for (const post of posts) {
    const id = (post.match(/data-post="([A-Za-z0-9_]+)\/(\d+)"/) || [])[2];
    if (!id) continue;
    const text = decodeTelegramText((post.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1]);
    const doc = post.match(/tgme_widget_message_document_title[^>]*>([^<]*)</);
    const extra = (post.match(/tgme_widget_message_document_extra[^>]*>([^<]*)</) || [])[1] || '';
    const audioIcon = /tgme_widget_message_document_icon[^"]*\baudio\b/.test(post);
    const audio = post.match(/tgme_widget_message_audio_title[^>]*>([^<]*)</);
    const voice = /tgme_widget_message_voice/.test(post);
    const voiceLen = (post.match(/tgme_widget_message_voice_duration[^>]*>([^<]*)</) || [])[1] || '';
    const docName = doc ? decodeTelegramText(doc[1]) : '';
    const isAudioFile = /\.(mp3|m4a|ogg|opus|wav|flac|aac)\s*$/i.test(docName);
    const generic = /^(audio|voice message|voice)?$/i.test(docName);
    let type = '';
    let title = '';
    let duration = '';
    const lenOf = (v) => { const m = String(v).trim().match(/^(\d{1,2}:)?\d{1,2}:\d{2}$/); return m ? m[0] : ''; };
    if (doc && (audioIcon || isAudioFile)) { type = 'audio'; title = generic ? text : docName.replace(/\.(mp3|m4a|ogg|opus|wav|flac|aac)$/i, ''); duration = lenOf(extra); }
    else if (doc) { type = /\.pdf\s*$/i.test(docName) ? 'book' : 'file'; title = docName; }
    else if (audio) { type = 'audio'; title = decodeTelegramText(audio[1]); duration = lenOf(extra); }
    else if (voice) { type = 'audio'; title = text || 'تسجيل صوتي'; duration = lenOf(voiceLen); }
    if (!type || type === 'file') continue;
    const by = type === 'audio' && !duration && extra && !/^[\d.,]+\s?(B|KB|MB|GB)$/i.test(extra.trim()) ? decodeTelegramText(extra) : '';
    if (type === 'audio' && !title && !text) title = 'تسجيل صوتي رقم ' + id;
    const cleanTitle = type === 'audio' ? normalizeAudioTitle(title || text || 'بدون عنوان') : (title || text || 'بدون عنوان');
    items.push({ id: Number(id), type, title: cleanTitle, note: text && text !== cleanTitle ? text : '', duration, by: type === 'audio' ? normalizeAudioAuthor(by) : by, url: `https://t.me/${channel}/${id}` });
  }
  return items.reverse();
}
const TELEGRAM_MAX_PAGES = 10;

/**
 * Read the public channel preview (newest first) and return its audio/book posts.
 * pages=N reads up to N preview pages, about 20 posts each, capped at TELEGRAM_MAX_PAGES.
 */
export async function fetchTelegramArchive(fetchImpl, pages) {
  const limit = Math.min(TELEGRAM_MAX_PAGES, Math.max(1, Number(pages) || 1));
  let items = [];
  let ok = false;
  try {
    let before = 0;
    for (let n = 0; n < limit; n++) {
      const src = `https://t.me/s/${TELEGRAM_LIBRARY_CHANNEL}` + (before ? `?before=${before}` : '');
      const res = await fetchImpl(src, { headers: { 'Accept-Language': 'ar,en' }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) break;
      const html = await res.text();
      ok = true;
      items = items.concat(parseTelegramLibrary(html));
      const ids = [...html.matchAll(/data-post="[A-Za-z0-9_]+\/(\d+)"/g)].map((m) => Number(m[1]));
      const lowest = ids.length ? Math.min(...ids) : 0;
      if (!lowest || lowest <= 1 || (before && lowest >= before)) break;
      before = lowest;
    }
  } catch { /* keep what was read */ }
  const seen = new Set();
  const unique = items.filter((i) => !seen.has(i.id) && seen.add(i.id));
  /* المجلس نفسه قد يُرفع مرتين على القناة: يبقى أحدث منشور لكل عنوان، فلا تتكرر الصفوف. */
  const byTitle = new Map();
  for (const item of unique) {
    const key = `${item.type}|${item.title}`;
    const kept = byTitle.get(key);
    if (!kept || item.id > kept.id) byTitle.set(key, item);
  }
  return { ok, items: [...byTitle.values()] };
}

/**
 * The audio archive as the members section serves it: the same recordings the public archive
 * plays, read from the site's own index (/v3/archive-audio.json) and linked to the lesson page
 * that plays them inside the site. No Telegram read and no Telegram link: a member's copy of a
 * majlis plays from Haress itself.
 * Cached in the Worker's edge cache for ten minutes so a member's page load reads the asset once.
 */
export async function memberArchiveItems(env, origin) {
  const cacheStore = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  const cacheKey = new Request('https://cache.haress.invalid/member-archive-v2');
  if (cacheStore) {
    try {
      const hit = await cacheStore.match(cacheKey);
      if (hit) {
        const body = await hit.json();
        if (Array.isArray(body.items)) return body.items;
      }
    } catch { /* cache is optional */ }
  }
  const { state, lessons } = await loadArchiveLessons(env, origin);
  const archive = state === 'ok' ? lessons
    .filter((lesson) => lesson.kind === 'audio' && lesson.audioUrl && lessonHref(lesson))
    .map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      duration: durationLabel(lesson.durationSeconds),
      by: AUDIO_AUTHOR_NAME,
      url: lessonHref(lesson)
    })) : [];
  if (cacheStore && archive.length) {
    try {
      await cacheStore.put(cacheKey, new Response(JSON.stringify({ items: archive }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600' }
      }));
    } catch { /* cache is optional */ }
  }
  return archive;
}

async function telegramLibraryRoute(request, fetchImpl) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/telegram-library') return null;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers });
  // Cache key is built from the two accepted params only, so extra query params cannot skip the cache.
  const pages = Math.min(TELEGRAM_MAX_PAGES, Math.max(1, parseInt(url.searchParams.get('pages') || '1', 10) || 1));
  const onlyAudio = url.searchParams.get('type') === 'audio';
  const cacheStore = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  const cacheKey = new Request(`${url.origin}/api/telegram-library?type=${onlyAudio ? 'audio' : 'all'}&pages=${pages}`, { method: 'GET' });
  if (cacheStore) {
    try { const hit = await cacheStore.match(cacheKey); if (hit) return hit; } catch { /* no cache */ }
  }
  const loaded = await fetchTelegramArchive(fetchImpl, pages);
  const ok = loaded.ok;
  const items = loaded.items.filter((i) => !onlyAudio || i.type === 'audio');
  const response = new Response(JSON.stringify({ channel: TELEGRAM_LIBRARY_CHANNEL, ok, items }), { status: 200, headers });
  if (cacheStore && ok && items.length) {
    try { await cacheStore.put(cacheKey, response.clone()); } catch { /* cache is optional */ }
  }
  return response;
}

async function telegramDocumentsRoute(request, fetchImpl) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/telegram-documents') return null;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers });
  // التخزين من pages والموضع فقط: أي معامل آخر لا يفتح نسخة جديدة.
  const pages = Math.min(10, Math.max(1, parseInt(url.searchParams.get('pages') || '2', 10) || 2));
  // before=h1:123,h2:456 — موضع التصفّح لكل قناة، والفهرس يُقرأ على دفعات.
  const cursors = {};
  for (const pair of String(url.searchParams.get('before') || '').split(',')) {
    const [handle, id] = pair.split(':');
    if (/^[A-Za-z0-9_]{1,64}$/.test(handle || '') && /^\d{1,12}$/.test(id || '')) cursors[handle] = Number(id);
  }
  const cacheStore = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  const cacheKey = new Request(`${url.origin}/api/telegram-documents?pages=${pages}&before=${Object.keys(cursors).sort().map((k) => k + ':' + cursors[k]).join(',')}`, { method: 'GET' });
  if (cacheStore) {
    try { const hit = await cacheStore.match(cacheKey); if (hit) return hit; } catch { /* no cache */ }
  }
  const loaded = await fetchTelegramDocuments(fetchImpl, pages, DOCUMENT_CHANNELS, cursors);
  const response = new Response(JSON.stringify({ ok: loaded.ok, channels: DOCUMENT_CHANNELS, items: loaded.items, next: loaded.next, more: loaded.more }), { status: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=43200' } });
  if (cacheStore && loaded.ok && loaded.items.length) {
    try { await cacheStore.put(cacheKey, response.clone()); } catch { /* cache is optional */ }
  }
  return response;
}

import { paytabsRoute } from './paytabs.js';
import { publicApiRoute } from './public-api.js';
import { answeredQuestionsRoute } from './answered-questions.js';
import { dailyQuestionRoute } from './daily-question.js';
import { authGateRoute } from './auth-gate.js';
import { adminApiRoute } from './admin-api.js';
import { memberApiRoute } from './members.js';
import { bookOwnershipRoute } from './book-ownership.js';
import { accountDeletionRoute } from './account-deletion.js';
import { readerRequestMode, readerPathBlocked, readerUnavailable, readerPage } from './play-reader.js';
import { ASSETLINKS } from './assetlinks.js';
import { adminLoginRoute } from './admin-login.js';
import { cairoDay, dayOffset, trackNameProblem } from './site-stats.js';
import { approvalApiRoute } from './approval-api.js';
import { mediaWebhookRoute } from './media-bot.js';
import { groupArchive } from './youtube-series.js';
import { lessonPageRoute, lessonOgImageRoute, lessonHref, loadArchiveLessons, durationLabel } from './lesson-page.js';
import { v3ViewHeadRoute } from './v3-view-head.js';
import { lessonCatalog, lessonsApiRoute, sitemapRoute } from './lessons-api.js';
import { lessonIndexRoute } from './lesson-index.js';
import { reelsRoute } from './reels-api.js';
export { MediaBotQueue } from './media-bot.js';
export { SiteStats } from './site-stats.js';
export { AdminDirectory } from './admin-directory.js';
export { AdminLoginLimiter } from './admin-login-limiter.js';
export { AgentChat } from './agent-chat.js';
export { AgentHeartbeat } from './agent-heartbeat.js';
export { AssistantLimiter, AssistantLog } from './assistant-store.js';
import { heartbeatRoute } from './agent-heartbeat.js';
import { DOCUMENT_CHANNELS, fetchTelegramDocuments, documentImageResponse } from './telegram-documents.js';
import { runHealthProbe } from './agent-health-probe.js';
import { assistantRoute } from './assistant.js';
import { dhikrGuardRoute } from './dhikr-guard.js';
import { visitorLocationRoute } from './visitor-location.js';
import { instrumentFetch } from './error-reporting.js';

// Book PDFs are ~10-13 MB parts. Workers static assets answer a Range request for them with the
// whole file (200), so pdf.js had to download every part in full before showing page 1, which
// timed out on a normal phone connection. This answers byte ranges itself (206) from the asset
// stream, so the reader only downloads the pages it needs.
const BOOK_PDF_PATH = /^\/books\/[A-Za-z0-9_.-]+\.pdf$/;

export function parseByteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '') || !Number.isFinite(size) || size <= 0) return null;
  let start; let end;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return { unsatisfiable: true };
    start = Math.max(0, size - suffix); end = size - 1;
  } else {
    start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return { unsatisfiable: true };
  return { start, end };
}

function sliceStream(body, start, length) {
  let skipped = 0; let sent = 0;
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      while (true) {
        if (sent >= length) { controller.close(); reader.cancel().catch(() => {}); return; }
        const { done, value } = await reader.read();
        if (done) { controller.close(); return; }
        let chunk = value;
        if (skipped < start) {
          const skip = Math.min(start - skipped, chunk.length);
          skipped += skip; chunk = chunk.subarray(skip);
          if (!chunk.length) continue;
        }
        const take = Math.min(length - sent, chunk.length);
        sent += take;
        controller.enqueue(take === chunk.length ? chunk : chunk.subarray(0, take));
        return;
      }
    },
    cancel(reason) { return reader.cancel(reason); }
  });
}

export async function bookPdfRoute(request, env) {
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method) || !BOOK_PDF_PATH.test(url.pathname) || !env?.ASSETS?.fetch) return null;
  const upstream = await env.ASSETS.fetch(new Request(url.href, { method: 'GET' }));
  if (!upstream.ok || !upstream.body) return null;
  let size = Number(upstream.headers.get('content-length'));
  let bytes = null;
  // Production asset responses can arrive without Content-Length. Without a size no range can be
  // answered, so read the file (10-13 MB) and slice it from memory.
  if (!Number.isFinite(size) || size <= 0) {
    bytes = new Uint8Array(await upstream.arrayBuffer());
    size = bytes.byteLength;
    if (!size) return null;
  }
  const headers = new Headers(upstream.headers);
  headers.delete('content-length');
  const bodyOf = (start, length) => bytes
    ? bytes.subarray(start, start + length)
    : (start === 0 && length === size ? upstream.body : sliceStream(upstream.body, start, length));
  const cancelBody = () => { if (!bytes) upstream.body.cancel().catch(() => {}); };
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set('Content-Type', 'application/pdf');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=3600');
  headers.delete('content-encoding');
  const range = request.headers.has('range') ? parseByteRange(request.headers.get('range'), size) : null;
  const head = request.method === 'HEAD';
  if (range && range.unsatisfiable) {
    cancelBody();
    headers.set('Content-Range', 'bytes */' + size);
    return new Response(null, { status: 416, headers });
  }
  if (!range) {
    headers.set('Content-Length', String(size));
    if (head) cancelBody();
    return new Response(head ? null : bodyOf(0, size), { status: 200, headers });
  }
  const length = range.end - range.start + 1;
  headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size);
  headers.set('Content-Length', String(length));
  if (head) { cancelBody(); return new Response(null, { status: 206, headers }); }
  return new Response(bodyOf(range.start, length), { status: 206, headers });
}

// Audio is streamed from the release assets through the Worker, not linked directly, so the
// response is real audio with range support and no attachment disposition. Safari on iOS
// refuses to play a release asset inline (octet-stream + Content-Disposition: attachment), and
// the asset host sends no CORS header, so a direct link only plays in Chrome.
const AUDIO_STREAM_PATH = /^\/audio\/((?:majlis-[0-9]{3,4}|estraha-[0-9]{3,6}|academy-[0-9]{3,6}|recrdings-[0-9]{1,6})(?:-faststart)?\.(?:mp3|m4a))$/;
const AUDIO_RELEASE_BASE = 'https://github.com/aboserag925-alt/haress-audio/releases/download/majalis/';

// The type follows the file, never a single constant: an .m4a served as audio/mpeg makes the
// browser pick the MP3 demuxer, so the recording never reaches metadata and the player sits at 0:00.
export function audioContentType(name) {
  return /\.m4a$/i.test(String(name)) ? 'audio/mp4' : 'audio/mpeg';
}

// GitHub's release CDN answers a suffix range (bytes=-N) with 501, and that is exactly the request
// a browser sends to read the tail of an MP4 whose moov atom sits at the end: without it the player
// never reaches metadata and the recording sits at 0:00. The suffix is turned into an explicit
// range from the asset's real length, so the same file streams like any other.
const SUFFIX_RANGE = /^bytes=-(\d+)$/;

async function releaseLength(name, fetchImpl) {
  try {
    const head = await fetchImpl(AUDIO_RELEASE_BASE + name, { method: 'HEAD', redirect: 'follow' });
    const length = Number(head.headers.get('content-length'));
    return Number.isFinite(length) && length > 0 ? Math.floor(length) : 0;
  } catch (error) {
    return 0;
  }
}

export async function audioStreamRoute(request, env, fetchImpl = globalThis.fetch) {
  const url = new URL(request.url);
  const match = AUDIO_STREAM_PATH.exec(url.pathname);
  if (!match) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: 'GET, HEAD' } });
  }
  // Only a name from the fixed release, never an arbitrary destination.
  const upstreamHeaders = new Headers();
  let range = request.headers.get('range');
  const suffix = range ? SUFFIX_RANGE.exec(range.trim()) : null;
  if (suffix) {
    const size = await releaseLength(match[1], fetchImpl);
    const wanted = Math.min(Number(suffix[1]), size);
    range = size > 0 && wanted > 0 ? 'bytes=' + (size - wanted) + '-' + (size - 1) : null;
  }
  if (range) upstreamHeaders.set('range', range);
  upstreamHeaders.set('accept', '*/*');
  upstreamHeaders.set('accept-encoding', 'identity');
  let upstream;
  try {
    upstream = await fetchImpl(AUDIO_RELEASE_BASE + match[1], { method: 'GET', headers: upstreamHeaders, redirect: 'follow' });
  } catch (error) {
    upstream = null;
  }
  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream && [404, 416].includes(upstream.status) ? upstream.status : 502;
    return new Response(null, { status, headers: { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' } });
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set('Content-Type', audioContentType(match[1]));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Cache-Control', 'public, max-age=86400');
  const length = upstream.headers.get('content-length');
  if (length) headers.set('Content-Length', length);
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) headers.set('Content-Range', contentRange);
  if (request.method === 'HEAD') {
    if (upstream.body && typeof upstream.body.cancel === 'function') upstream.body.cancel().catch(() => {});
    return new Response(null, { status: upstream.status, headers });
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

/*
 * إذاعة القرآن الكريم من القاهرة تبثّ على راديو جار عبر HTTP فقط (stream.radiojar.com يحوّل
 * إلى عقدة بلا TLS)، والمتصفح يمنع وسيطًا غير مشفّر داخل صفحة مشفّرة، فيُمرَّر البث من هنا
 * بنفس أصل الموقع. لا يُخزَّن شيء ولا يُعاد توجيه الطلب إلى وجهة يختارها الزائر: المصدر ثابت.
 */
const QURAN_RADIO_PATH = '/api/quran-radio';
const QURAN_RADIO_UPSTREAM = 'http://stream.radiojar.com/8s5u5tpdtwzuv';

export async function quranRadioRoute(request, env, fetchImpl = globalThis.fetch) {
  if (new URL(request.url).pathname !== QURAN_RADIO_PATH) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: 'GET, HEAD' } });
  }
  let upstream = null;
  try {
    upstream = await fetchImpl(QURAN_RADIO_UPSTREAM, {
      method: 'GET',
      redirect: 'follow',
      headers: { accept: 'audio/mpeg,*/*', 'accept-encoding': 'identity', 'user-agent': 'HaressRadio/1.0' }
    });
  } catch (error) {
    upstream = null;
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Cache-Control', 'no-store');
  if (!upstream || !upstream.ok || !upstream.body) {
    return new Response(null, { status: 502, headers });
  }
  headers.set('Content-Type', 'audio/mpeg');
  if (request.method === 'HEAD') {
    if (upstream.body && typeof upstream.body.cancel === 'function') upstream.body.cancel().catch(() => {});
    return new Response(null, { status: 200, headers });
  }
  return new Response(upstream.body, { status: 200, headers });
}

/*
 * نطاق واحد للموقع: www.horrass96.com يخدم نفس الصفحات بلا تحويل، فتظهر نسختان لكل
 * صفحة في فهرس Google وتتفرّق الإشارات بينهما. التحويل هنا 301 دائم إلى الأصل، ويحفظ
 * المسار والاستعلام. (نطاق العامل نفسه، *.workers.dev، لا يبدأ بـwww فلا يتأثر.)
 */
export function wwwRedirect(url, method) {
  const host = String(url.hostname || '').toLowerCase();
  if (host.indexOf('www.') !== 0 || host.length <= 4) return null;
  const target = new URL(url.href);
  target.hostname = host.slice(4);
  const permanent = method === 'GET' || method === 'HEAD' || !method;
  return new Response(null, {
    status: permanent ? 301 : 308,
    headers: {
      Location: target.href,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function handleRequest(request, env, fetchImpl = globalThis.fetch, ctx) {
  const url = new URL(request.url);
  const redirected = wwwRedirect(url, request.method);
  if (redirected) return redirected;
  const mode = readerRequestMode(url, env);
  if (url.pathname === '/.well-known/assetlinks.json' && ['GET', 'HEAD'].includes(request.method)) {
    return new Response(request.method === 'HEAD' ? null : ASSETLINKS, {status: 200, headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    }});
  }
  if (mode === 'disabled') return readerUnavailable(503);
  if (mode === 'reader' && readerPathBlocked(url.pathname)) return readerUnavailable(404);
  if (mode === 'reader' && (request.headers.has('If-None-Match') || request.headers.has('If-Modified-Since'))) {
    const headers = new Headers(request.headers);
    headers.delete('If-None-Match');
    headers.delete('If-Modified-Since');
    request = new Request(request, {headers});
  }
  const response = await routeRequest(request, env, fetchImpl, ctx);
  return mode === 'reader' ? readerPage(response, url) : response;
}

async function routeRequest(request, env, fetchImpl, ctx) {
  // لوحة المشرف صفحة مستقلة لها عنوان قصير نظيف (/dashboard) بدل امتداد الملف.
  if (['GET', 'HEAD'].includes(request.method)) {
    const dashboardUrl = new URL(request.url);
    if (dashboardUrl.pathname === '/dashboard' || dashboardUrl.pathname === '/dashboard/') {
      dashboardUrl.pathname = '/dashboard/';
      request = new Request(dashboardUrl.href, request);
    }
  }
  // خريطة الموقع تُبنى من البيانات نفسها: الصفحات الثابتة وكل صفحة درس.
  const sitemap = await sitemapRoute(request, env, fetchImpl, { channelId: LIVE_CHANNEL_ID, loadYoutube: () => youtubeItemsForApi(env, fetchImpl) });
  if (sitemap) return sitemap;

  /*
   * فهرس الدروس: صفحة HTML من العامل فيها رابط <a> لكل صفحة درس، مقسّمة صفحات.
   * من هنا يصل الزاحف إلى الدروس بروابط داخلية، لا من خريطة الموقع وحدها.
   */
  const lessonIndex = await lessonIndexRoute(request, env, fetchImpl, {
    securityHeaders: SECURITY_HEADERS,
    loadLessons: async () => {
      const catalog = await lessonCatalog(request, env, fetchImpl, { channelId: LIVE_CHANNEL_ID, loadYoutube: () => youtubeItemsForApi(env, fetchImpl) });
      return catalog.lessons;
    }
  });
  if (lessonIndex) return lessonIndex;

  const discovery = await publicDiscovery(request, env);
  if (discovery) return discovery;
  // Keep V3 assets and service-worker scope isolated, with a reversible entry redirect.
  const entryUrl = new URL(request.url);
  if (['GET', 'HEAD'].includes(request.method) &&
      ['/', '/index.html'].includes(entryUrl.pathname)) {
    entryUrl.pathname = '/v3/';
    return new Response(null, { status: 307, headers: {
      ...SECURITY_HEADERS, Location: entryUrl.href, 'Cache-Control': 'no-store',
      Vary: 'Accept, Authorization, Cookie',
      Link: '</.well-known/api-catalog>; rel="api-catalog", </docs/api.md>; rel="service-doc"; type="text/markdown", </index.md>; rel="alternate"; type="text/markdown"'
    }});
  }
  // عدّادات الأذكار تفضل على الجهاز: الخادم يرفض كتابتها أو إرجاعها بدل ما يحفظها.
  const dhikrGuard = dhikrGuardRoute(request);
  if (dhikrGuard) return dhikrGuard;

  // مكان الزائر التقريبي من شبكة Cloudflare، عشان مواقيت الصلاة تظهر من غير إذن تحديد موقع.
  const visitorLocation = visitorLocationRoute(request);
  if (visitorLocation) return visitorLocation;

  const bookPdf = await bookPdfRoute(request, env);
  if (bookPdf) return bookPdf;
  const audioStream = await audioStreamRoute(request, env, fetchImpl);
  if (audioStream) return audioStream;
  const quranRadio = await quranRadioRoute(request, env, fetchImpl);
  if (quranRadio) return quranRadio;
  const supabaseProxied = await proxyToSupabaseFunction(request, env, fetchImpl);
  if (supabaseProxied) return supabaseProxied;

  const liveStatus = await liveStatusRoute(request, fetchImpl, env);
  if (liveStatus) return liveStatus;
  const youtubeVideos = await youtubeVideosRoute(request, fetchImpl, env);
  if (youtubeVideos) return youtubeVideos;
  const youtubeArchive = await youtubeArchiveRoute(request, fetchImpl, env);
  if (youtubeArchive) return youtubeArchive;
  const paytabs = await paytabsRoute(request, env, fetchImpl);
  if (paytabs) return paytabs;
  const telegramLibrary = await telegramLibraryRoute(request, fetchImpl);
  if (telegramLibrary) return telegramLibrary;
  const telegramDocuments = await telegramDocumentsRoute(request, fetchImpl);
  if (telegramDocuments) return telegramDocuments;
  const documentImage = await documentImageResponse(request, fetchImpl);
  if (documentImage) return documentImage;

  const mediaWebhook = await mediaWebhookRoute(request, env, ctx);
  if (mediaWebhook) return mediaWebhook;

  const authGate = await authGateRoute(request, env, fetchImpl);
  if (authGate) return authGate;

  // المسارات العامة الثلاثة (المكتبة وملفاتها وسؤال الزائر) تُخدم من العامل نفسه؛
  // وإن نقصت إعداداتها ينتهي الطلب بـ 404 عربي، فلا يوجد وكيل خارجي بعد الآن.
  const nativePublic = await publicApiRoute(request, env, fetchImpl);
  if (nativePublic) return nativePublic;

  // «الأسئلة والأجوبة»: قراءة عامة للأسئلة التي وافق الفريق على نشرها فقط، بلا أي بيانات سائل.
  const answeredQuestions = await answeredQuestionsRoute(request, env, fetchImpl);
  if (answeredQuestions) return answeredQuestions;

  // «سؤال اليوم»: سؤال واحد منشور ومعتمد، بجوابه ومصدره من مكتبة الموقع.
  const dailyQuestion = await dailyQuestionRoute(request, env, fetchImpl);
  if (dailyQuestion) return dailyQuestion;

  // قسم المشتركين: كل ما فيه يُقرأ هنا بعد التحقق من رمز الجلسة وحالة الاشتراك،
  // ولا يُكشف محتواه لغير المشترك النشط.
  const deletion = await accountDeletionRoute(request, env, fetchImpl);
  if (deletion) return deletion;

  const ownedBooks = await bookOwnershipRoute(request, env, fetchImpl);
  if (ownedBooks) return ownedBooks;

  const member = await memberApiRoute(request, env, fetchImpl, {
    archive: () => memberArchiveItems(env, new URL(request.url).origin)
  });
  if (member) return member;

  // فيد الريلز: أحدث فيديوهات القناة، بكاش على الحافة ومفتاح من البيئة وحده.
  const reels = await reelsRoute(request, env, fetchImpl, { channelId: LIVE_CHANNEL_ID });
  if (reels) return reels;

  // واجهة الدروس: درس واحد بكل حقوله، وبحث كل نتيجته تحمل رابط صفحتها.
  const lessonsApi = await lessonsApiRoute(request, env, fetchImpl, { channelId: LIVE_CHANNEL_ID, loadYoutube: () => youtubeItemsForApi(env, fetchImpl) });
  if (lessonsApi) return lessonsApi;

  // صورة بطاقة المشاركة لكل درس: تُقدَّم من نطاق الموقع، لا من نطاق العامل ولا من يوتيوب.
  const lessonOgImage = await lessonOgImageRoute(request, env, fetchImpl, { channelId: LIVE_CHANNEL_ID });
  if (lessonOgImage) return lessonOgImage;

  // Private visitor counter: the page posts here once per load, and the answer is always 204 so
  // the visitor never waits on it. Nothing is written for a bot-looking request and nothing is
  // returned that a client could use.
  if (new URL(request.url).pathname === '/api/track') {
    if (request.method !== 'POST') return new Response(null, { status: 204 });
    try {
      const body = await request.json();
      const stats = env && env.SITE_STATS;
      if (stats) {
        const kind = body && body.kind === 'item' ? 'item' : 'page';
        const name = String((body && body.name) || '').slice(0, 120);
        if (name && !trackNameProblem(kind, name)) {
          const id = stats.idFromName('site');
          await stats.get(id).fetch('https://site-stats/hit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ day: cairoDay(), kind, name })
          });
        }
      }
    } catch { /* counting must never surface an error to the visitor */ }
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }

  // Username sign-in for the admin pages: the Worker takes the username and the password,
  // signs in to Supabase itself, and returns the session. The account's email address is never
  // sent to the browser (the old /api/admin/lookup answered anonymous callers with it).
  const adminLogin = await adminLoginRoute(request, env, fetchImpl);
  if (adminLogin) return adminLogin;

  // /api/admin/lookup is gone: it falls through to the native /api 404 below.

  // Lectures, admin and health routes: served by the Worker once the public Supabase key is
  // configured; otherwise the request ends at the native /api 404 below.
  const telemetry = await heartbeatRoute(request, env);
  if (telemetry) return telemetry;
  const nativeAdmin = await adminApiRoute(request, env, fetchImpl);
  if (nativeAdmin) return nativeAdmin;

  // مساعد حارس: سؤال الزائر -> إجابة من مواد الموقع وحدها، بحد استخدام لكل عنوان IP.
  const assistant = await assistantRoute(request, env, fetchImpl);
  if (assistant) return assistant;
  const nativeApproval = await approvalApiRoute(request, env, fetchImpl);
  if (nativeApproval) return nativeApproval;

  // Unknown /api/* paths end here with a native 404. There is no catch-all proxy any more, so
  // nothing under /api/ can silently reach another service. /api/admin/audit, /api/admin/lookup
  // and /api/broadcast land here on purpose: the first two belong to the admin work that defines
  // them, and /api/broadcast is a realtime client default path, not one of our routes.
  if (apiPathFrom(new URL(request.url).pathname)) return apiNotFound();

  // كل درس له عنوانه: الصفحة نفسها، ورأسها يحمل عنوان الدرس وبطاقة مشاركته.
  const lessonPage = await lessonPageRoute(request, env, fetchImpl, { channelId: LIVE_CHANNEL_ID, securityHeaders: SECURITY_HEADERS });
  if (lessonPage) return lessonPage;

  // كل عرض من عروض /v3 له عنوانه ووصفه ورابطه القانوني في الرأس، لا رأس الصفحة الرئيسية.
  const v3ViewHead = await v3ViewHeadRoute(request, env, { securityHeaders: SECURITY_HEADERS });
  if (v3ViewHead) return v3ViewHead;

  if (['GET', 'HEAD'].includes(request.method) && V3_VIEW_PATH.test(new URL(request.url).pathname)) {
    const viewUrl = new URL(request.url);
    viewUrl.pathname = '/v3/';
    request = new Request(viewUrl.href, request);
  }

  // فيد الريلز صفحة مستقلة: /reels عنوان قصير إلى /v3/reels، والأصل يخدمه Assets كبقية
  // صفحات /v3. لا نعيد الكتابة إلى /v3/reels.html: Assets يحوّل كل *.html إلى عنوانه النظيف،
  // فتتحول /v3/reels إلى /v3/reels.html ثم ترجع /v3/reels، وهي حلقة تحويل لا تنتهي.
  if (['GET', 'HEAD'].includes(request.method) && REELS_PAGE_PATH.test(new URL(request.url).pathname)) {
    const reelsUrl = new URL(request.url);
    reelsUrl.pathname = '/v3/reels';
    return Response.redirect(reelsUrl.href, 307);
  }

  // خدمة الأصول الثابتة عبر ربط Cloudflare Assets (إن توفر).
  const assets = env && env.ASSETS;
  if (assets && typeof assets.fetch === 'function') {
    const response = await assets.fetch(request);
    // Add security headers to static responses
    const newHeaders = new Headers(response.headers);
    const url = new URL(request.url);
    if (response.ok && ['/', '/index.html'].includes(url.pathname)) {
      newHeaders.append('Vary', 'Accept, Authorization, Cookie');
      newHeaders.append('Link', '</.well-known/api-catalog>; rel="api-catalog", </docs/api.md>; rel="service-doc"; type="text/markdown", </index.md>; rel="alternate"; type="text/markdown"');
    }
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      newHeaders.set(key, value);
    }
    const privateAssetRequest = request.headers.has('authorization') || request.headers.has('cookie');
    if (response.ok && url.searchParams.has('v') &&
        /\.(?:css|js|json|svg|jpg|png|webp|woff2?)$/i.test(url.pathname)) {
      newHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (response.ok && STATIC_FONT_PATH.test(url.pathname)) {
      // الخطوط ملفات ثابتة باسم لا يتغير؛ إن استُبدل ملف يُغيَّر اسمه.
      newHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (response.ok && STATIC_IMAGE_PATH.test(url.pathname)) {
      // الصور بلا ?v: شهر كامل ثم إعادة تحقق في الخلفية يوم إضافي.
      newHeaders.set('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
    } else if (response.ok && SHARED_ROOT_SCRIPTS.has(url.pathname)) {
      newHeaders.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
    } else if (privateAssetRequest) {
      newHeaders.set('Cache-Control', 'no-store');
    } else if (response.ok && (url.pathname.endsWith('.html') || url.pathname === '/v3/')) {
      newHeaders.set('Cache-Control', 'public, max-age=60');
    }
    if (response.status === 404 && !url.pathname.startsWith('/api/')) {
      return pageNotFound();
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  }

  return apiNotFound();
}

// صفحة خطأ عربية: الرابط القديم أو الخطأ في العنوان كان يُرجع صفحة بيضاء تمامًا.
function pageNotFound() {
  const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>الصفحة غير موجودة | استراحة أهل الأثر</title>
<link rel="stylesheet" href="/not-found.css"></head>
<body><main><h1>الصفحة غير موجودة</h1><p>الرابط الذي فتحته غير متاح. يمكنك العودة إلى الرئيسية أو إلى المكتبة.</p><p><a href="/v3/">العودة إلى الرئيسية</a><a class="alt" href="/v3/library">المكتبة</a></p></main></body></html>`;
  return new Response(html, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS
    }
  });
}

function apiNotFound() {
  return new Response(JSON.stringify({ error: 'الصفحة غير موجودة.' }), {
    status: 404,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    }
  });
}

export default {
  // الأخطاء غير المعالجة في طلبات الموقع تُبلَّغ إلى Sentry عبر السر SENTRY_DSN؛ بدون السر
  // يبقى السلوك كما هو تمامًا. بلا تتبع أداء وبلا بيانات شخصية.
  fetch: instrumentFetch((request, env, ctx) => handleRequest(request, env, globalThis.fetch, ctx)),
  // Cron: probe each agent's own health endpoint and record what answered. Inert until
  // AGENT_HEALTH_URLS names a URL, so a deploy of this handler reports nothing on its own.
  async scheduled(event, env, ctx) {
    const work = runHealthProbe(env, globalThis.fetch, Date.now()).then(result => {
      // A background job that says nothing is indistinguishable from one that never ran.
      console.log(JSON.stringify({
        event: 'agent_health_probe',
        cron: typeof event?.cron === 'string' ? event.cron : null,
        probed: result.probed.length,
        rejected: result.rejected.length,
        unconfigured: result.unconfigured.length,
        watched: result.watched.length
      }));
      return result;
    });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work); else await work;
  }
};
