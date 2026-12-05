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
const V3_VIEW_PATH = /^\/v3\/(?:worship(?:\/(?:qibla|adhkar))?|library(?:\/hadith(?:\/bukhari)?)?|sections|questions|council|account|suggestions|sponsors|greats|lectures|members)\/?$/;
const STATIC_FONT_PATH = /\.(?:woff2?|ttf|otf)$/i;
const SHARED_ROOT_SCRIPTS = new Set(['/auth-client.js', '/runtime-config.js', '/supabase-config.js', '/turnstile-config.js', '/onesignal-config.js']);
const STATIC_IMAGE_PATH = /\.(?:avif|webp|jpe?g|png|gif|svg|ico)$/i;

// صفحة عرض تجريبي غير منشورة: أرشيف متحدث آخر كما يمكن أن يظهر على المنصة. لا تُربط من أي
// قائمة في الموقع، وتحمل noindex، والبيانات تقرأ من ملف ثابت داخل app/demo/.
const DEMO_HOME_PATH = /^\/demo\/hazem\/?$/;
const DEMO_LESSON_PATH = /^\/demo\/hazem\/lesson\/(\d{1,9})\/?$/;
const DEMO_DATA_PATH = '/demo/hazem-videos.json';

// Keep this policy identical to server/security-headers.js (a parity test enforces it).
// 'unsafe-inline' for scripts is a temporary concession: app/index.html, index.html and
// app/admin.html still use inline <script> blocks and onclick="" handlers. Remove it after
// moving them to external files, then switch script-src to 'self' only.
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.youtube.com https://static.cloudflareinsights.com https://cdn.onesignal.com https://api.onesignal.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com https://cloudflareinsights.com https://onesignal.com https://api.onesignal.com; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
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

async function proxyToBackend(request, backendUrl, fetchImpl, env, cacheRequest = request) {
  const requestUrl = new URL(request.url);
  const apiPath = apiPathFrom(requestUrl.pathname);
  if (!apiPath) return null;

  if (!isSecureBackendUrl(backendUrl)) {
    return new Response(
      JSON.stringify({ error: 'خادم الواجهة الخلفية غير مضبط بشكل آمن.' }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff'
        }
      }
    );
  }

  const targetUrl = new URL(apiPath, backendUrl);
  // Preserve query parameters used by filtered, paginated, and searched API requests.
  targetUrl.search = requestUrl.search;
  const target = targetUrl.href;

  // Remove any client-supplied x-client-ip, then inject real IP + proxy secret
  const headers = copyHeaders(request.headers);
  const realIp = request.headers.get('cf-connecting-ip') || '';
  if (realIp) {
    headers.set('x-client-ip', realIp);
  }
  if (env && env.PROXY_SHARED_SECRET) {
    headers.set('x-proxy-secret', env.PROXY_SHARED_SECRET);
  }

  const init = {
    method: request.method,
    headers: headers,
    body: request.body,
    signal: request.signal
  };

  try {
    const response = await fetchImpl(target, init);
    const outHeaders = {};
    for (const [key, value] of response.headers.entries()) {
      const lower = key.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower)) continue;
      outHeaders[key] = value;
    }
    // Add security headers to API responses too
    outHeaders['X-Content-Type-Options'] = 'nosniff';
    const proxiedResponse = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders
    });
    return withPublicGetCache(cacheRequest, proxiedResponse, requestUrl.pathname);
  } catch {
    return new Response(
      JSON.stringify({ error: 'تعذر الاتصال بالخادم الخلفي.' }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff'
        }
      }
    );
  }
}

const LIBRARY_BACKEND_ORIGIN = 'https://haress-production.up.railway.app';
const LIBRARY_PATH = /^\/api\/library(?:\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/i;

async function proxyPublicLibraryRoutes(request, env, fetchImpl, url) {
  if (!env || env.DEPLOYMENT_ENV !== 'production' || !env.LIBRARY_BACKEND_URL) return null;
  const isLibrary = LIBRARY_PATH.test(url.pathname);
  const isQuestions = url.pathname === '/api/questions';
  if (!isLibrary && !isQuestions) return null;
  const allowed = isLibrary ? ['GET', 'HEAD'] : ['POST'];
  if (!allowed.includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: allowed.join(', ') } });
  }
  // Only the recovered existing source, not an arbitrary destination.
  if (String(env.LIBRARY_BACKEND_URL) !== LIBRARY_BACKEND_ORIGIN) return new Response(null, { status: 503 });
  const forwarded = new Request(request);
  forwarded.headers.delete('authorization');
  forwarded.headers.delete('cookie');
  forwarded.headers.delete('apikey');
  return proxyToBackend(forwarded, LIBRARY_BACKEND_ORIGIN, fetchImpl, {}, request);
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
    items.push({ id, title, published: sn.publishedAt || '', url: `https://www.youtube.com/watch?v=${id}` });
  }
  return items;
}
async function youtubeApiList(env, fetchImpl, pageToken) {
  const key = env && typeof env.YOUTUBE_API_KEY === 'string' ? env.YOUTUBE_API_KEY.trim() : '';
  if (!key) return null;
  const api = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  api.searchParams.set('part', 'snippet');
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
async function youtubeVideosRoute(request, fetchImpl, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/youtube-videos') return null;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET') return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers });
  let items = [];
  let ok = false;
  const viaApi = await youtubeApiList(env, fetchImpl, url.searchParams.get('page'));
  if (viaApi) {
    return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok: true, source: 'api', items: viaApi.items, nextPageToken: viaApi.nextPageToken }), { status: 200, headers });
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
  const cacheKey = new Request('https://cache.haress.invalid/api/youtube-archive');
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
  const body = JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok: true, source: 'api', total: grouped.items.length, series: grouped.series, items: grouped.items.map(({ id, title, published, series, episode }) => ({ id, title, published, series, episode, url: `https://www.youtube.com/watch?v=${id}` })) });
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
    items.push({ id: Number(id), type, title: title || text || 'بدون عنوان', note: text && text !== title ? text : '', duration, by, url: `https://t.me/${channel}/${id}` });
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
  return { ok, items: items.filter((i) => !seen.has(i.id) && seen.add(i.id)) };
}

/**
 * The audio archive as the members section serves it. Cached in the Worker's edge cache for
 * ten minutes so a member's page load does not call t.me, and so the list is the same one the
 * public archive shows.
 */
async function memberArchiveItems(env, fetchImpl) {
  const cacheStore = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  const cacheKey = new Request('https://cache.haress.invalid/member-archive');
  if (cacheStore) {
    try {
      const hit = await cacheStore.match(cacheKey);
      if (hit) {
        const body = await hit.json();
        if (Array.isArray(body.items)) return body.items;
      }
    } catch { /* cache is optional */ }
  }
  const { items } = await fetchTelegramArchive(fetchImpl, 6);
  const archive = items
    .filter((item) => item.type === 'audio')
    .map(({ id, title, duration, by, url }) => ({ id, title, duration, by, url }));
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

import { paytabsRoute } from './paytabs.js';
import { publicApiRoute } from './public-api.js';
import { authGateRoute } from './auth-gate.js';
import { adminApiRoute } from './admin-api.js';
import { memberApiRoute } from './members.js';
import { adminLoginRoute } from './admin-login.js';
import { cairoDay, dayOffset, trackNameProblem } from './site-stats.js';
import { approvalApiRoute } from './approval-api.js';
import { mediaWebhookRoute } from './media-bot.js';
import { groupArchive } from './youtube-series.js';
export { MediaBotQueue } from './media-bot.js';
export { SiteStats } from './site-stats.js';
export { AdminDirectory } from './admin-directory.js';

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
// response is real audio/mpeg with range support and no attachment disposition. Safari on iOS
// refuses to play a release asset inline (octet-stream + Content-Disposition: attachment), and
// the asset host sends no CORS header, so a direct link only plays in Chrome.
const AUDIO_STREAM_PATH = /^\/audio\/((?:majlis-[0-9]{3,4}|estraha-[0-9]{3,6}|academy-[0-9]{3,6}|recrdings-[0-9]{1,6})\.(?:mp3|m4a))$/;
const AUDIO_RELEASE_BASE = 'https://github.com/aboserag925-alt/haress-audio/releases/download/majalis/';

export async function audioStreamRoute(request, env, fetchImpl = globalThis.fetch) {
  const url = new URL(request.url);
  const match = AUDIO_STREAM_PATH.exec(url.pathname);
  if (!match) return null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: 'GET, HEAD' } });
  }
  // Only a name from the fixed release, never an arbitrary destination.
  const upstreamHeaders = new Headers();
  const range = request.headers.get('range');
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
  headers.set('Content-Type', 'audio/mpeg');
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

function demoEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const DEMO_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function demoDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return String(iso || '');
  return Number(match[3]) + ' ' + (DEMO_MONTHS[Number(match[2]) - 1] || '') + ' ' + match[1];
}

async function demoVideos(env, origin) {
  const assets = env && env.ASSETS;
  if (!assets || typeof assets.fetch !== 'function') return null;
  try {
    const response = await assets.fetch(new Request(new URL(DEMO_DATA_PATH, origin).href));
    if (!response || !response.ok) return null;
    const data = await response.json();
    return data && Array.isArray(data.videos) ? data : null;
  } catch { return null; }
}

function demoLessonHtml(video, url) {
  const title = demoEscape(video.t);
  const image = demoEscape(video.img || video.th || '');
  const date = demoEscape(demoDate(video.d));
  const pageUrl = demoEscape(url.origin + '/demo/hazem/lesson/' + video.id);
  const source = demoEscape(video.src || '');
  const player = video.yt
    ? '<iframe class="frame" src="https://www.youtube-nocookie.com/embed/' + demoEscape(video.yt) +
      '" title="' + title + '" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>'
    : '<video class="frame" controls preload="metadata" poster="' + image + '" src="' + source + '"></video>';
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow,noarchive">' +
    '<meta name="theme-color" content="#08251A">' +
    '<title>' + title + ' | د/ حازم طه إسماعيل — عرض تجريبي</title>' +
    '<meta property="og:type" content="video.other">' +
    '<meta property="og:site_name" content="أهل الأثر">' +
    '<meta property="og:locale" content="ar_AR">' +
    '<meta property="og:title" content="' + title + '">' +
    '<meta property="og:description" content="حلقة من أرشيف د/ حازم طه إسماعيل — عرض تجريبي على منصة أهل الأثر.">' +
    '<meta property="og:image" content="' + image + '">' +
    '<meta property="og:url" content="' + pageUrl + '">' +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<link rel="icon" href="/favicon.ico" sizes="48x48 32x32 16x16">' +
    '<link rel="stylesheet" href="/v3/fonts.css">' +
    '<style>:root{--green:#08251A;--gold:#C9A227;--gold-pale:#F2D9A4;--line:rgba(201,162,39,.28);--muted:#A9B7AE}' +
    '*{box-sizing:border-box}body{margin:0;background:linear-gradient(180deg,#071F16,#08251A 40%,#061C14);color:#F4EFE3;' +
    "font-family:'IBM Plex Sans Arabic',system-ui,sans-serif;line-height:1.8;min-height:100vh}" +
    'a{color:var(--gold-pale)}.wrap{max-width:900px;margin:0 auto;padding:0 18px}' +
    '.top{display:flex;align-items:center;gap:10px;min-height:58px;border-bottom:1px solid var(--line)}' +
    '.top img{width:32px;height:32px;border-radius:8px;border:1px solid var(--line)}' +
    ".top b{font-family:'Noto Naskh Arabic',serif;font-size:18px}" +
    '.badge{margin-inline-start:auto;font-size:12px;border:1px solid var(--gold);color:var(--gold-pale);border-radius:999px;padding:4px 11px}' +
    '.frame{width:100%;aspect-ratio:16/9;border:1px solid var(--line);border-radius:16px;background:#04140E;display:block;margin:22px 0 0}' +
    "h1{font-family:'Noto Naskh Arabic',serif;font-size:clamp(21px,3.4vw,32px);line-height:1.5;margin:20px 0 8px;color:#FFF6DF}" +
    '.meta{color:var(--muted);font-size:13px;margin:0 0 16px}' +
    '.actions{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 26px}' +
    '.actions a{border:1px solid var(--gold);border-radius:999px;padding:9px 18px;text-decoration:none;font-size:14px}' +
    '.actions a.ghost{border-color:rgba(201,162,39,.35);color:#D9DFD8}' +
    '.note{border:1px solid var(--line);border-inline-start:3px solid var(--gold);border-radius:12px;padding:11px 14px;' +
    'background:rgba(242,217,164,.05);font-size:13px;color:#E7E2D5;margin:0 0 30px}' +
    'footer{border-top:1px solid var(--line);margin-top:10px;padding:18px 0 30px;color:var(--muted);font-size:13px}</style>' +
    '</head><body><div class="wrap"><div class="top"><img src="/icons/icon-192.png" alt="">' +
    '<b>أهل الأثر</b><span class="badge">عرض تجريبي · غير منشور</span></div>' +
    player +
    '<h1>' + title + '</h1>' +
    '<p class="meta">د/ حازم طه إسماعيل · ' + date + '</p>' +
    '<div class="actions"><a href="' + source + '" target="_blank" rel="noopener nofollow">المصدر الأصلي</a>' +
    '<a class="ghost" href="/demo/hazem">كل الحلقات</a></div>' +
    '<p class="note">هذه صفحة عرض تجريبية غير منشورة وغير مفهرسة. المحتوى والصور مأخوذة من أرشيف «دليل» كما هي، والحقوق محفوظة لأصحابها، والفيديو يُعرض من مصدره الأصلي.</p>' +
    '<footer>رابط هذه الحلقة: <span dir="ltr">' + pageUrl + '</span></footer></div></body></html>';
}

async function demoRoute(request, env) {
  if (!['GET', 'HEAD'].includes(request.method)) return null;
  const url = new URL(request.url);
  const match = DEMO_LESSON_PATH.exec(url.pathname);
  if (!match) return null;
  const id = Number(match[1]);
  const data = await demoVideos(env, url.origin);
  const video = data ? data.videos.find((item) => Number(item.id) === id) : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Cache-Control': 'public, max-age=300'
  };
  if (!video) {
    return new Response(request.method === 'HEAD' ? null :
      '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>الحلقة غير موجودة</title></head><body style="font-family:system-ui;padding:40px;text-align:center"><p>الحلقة غير موجودة في العرض التجريبي.</p><p><a href="/demo/hazem">كل الحلقات</a></p></body></html>',
    { status: 404, headers: { ...headers, 'Cache-Control': 'no-store' } });
  }
  return new Response(request.method === 'HEAD' ? null : demoLessonHtml(video, url), { status: 200, headers });
}

export async function handleRequest(request, env, fetchImpl = globalThis.fetch, ctx) {
  // لوحة المشرف صفحة مستقلة لها عنوان قصير نظيف (/dashboard) بدل امتداد الملف.
  if (['GET', 'HEAD'].includes(request.method)) {
    const dashboardUrl = new URL(request.url);
    if (dashboardUrl.pathname === '/dashboard' || dashboardUrl.pathname === '/dashboard/') {
      dashboardUrl.pathname = '/dashboard/';
      request = new Request(dashboardUrl.href, request);
    }
  }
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
  const bookPdf = await bookPdfRoute(request, env);
  if (bookPdf) return bookPdf;
  const audioStream = await audioStreamRoute(request, env, fetchImpl);
  if (audioStream) return audioStream;
  const supabaseProxied = await proxyToSupabaseFunction(request, env, fetchImpl);
  if (supabaseProxied) return supabaseProxied;

  // Production-only public routes (library list/files, question form) go to the recovered
  // Railway service. They drop credentials and never receive the proxy secret.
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

  // المسارات العامة الثلاثة (المكتبة وملفاتها وسؤال الزائر) تُخدم من العامل نفسه
  // عندما تكتمل إعداداتها؛ وإلا يكمل الطلب إلى وكيل Railway الحالي كما هو.
  const mediaWebhook = await mediaWebhookRoute(request, env, ctx);
  if (mediaWebhook) return mediaWebhook;

  const authGate = await authGateRoute(request, env, fetchImpl);
  if (authGate) return authGate;

  const nativePublic = await publicApiRoute(request, env, fetchImpl);
  if (nativePublic) return nativePublic;

  // قسم المشتركين: كل ما فيه يُقرأ هنا بعد التحقق من رمز الجلسة وحالة الاشتراك،
  // ولا يُكشف محتواه لغير المشترك النشط.
  const member = await memberApiRoute(request, env, fetchImpl, {
    archive: () => memberArchiveItems(env, fetchImpl)
  });
  if (member) return member;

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
  // configured; otherwise they continue to the Railway proxy below.
  const nativeAdmin = await adminApiRoute(request, env, fetchImpl);
  if (nativeAdmin) return nativeAdmin;
  const nativeApproval = await approvalApiRoute(request, env, fetchImpl);
  if (nativeApproval) return nativeApproval;

  const libraryPublic = await proxyPublicLibraryRoutes(request, env, fetchImpl, entryUrl);
  if (libraryPublic) return libraryPublic;

  // Unknown /api/* paths end here with a native 404. There is no catch-all proxy any more, so
  // nothing under /api/ can silently reach another service. /api/admin/audit, /api/admin/lookup
  // and /api/broadcast land here on purpose: the first two belong to the admin work that defines
  // them, and /api/broadcast is a realtime client default path, not one of our routes.
  if (apiPathFrom(new URL(request.url).pathname)) return apiNotFound();

  const demo = await demoRoute(request, env);
  if (demo) return demo;

  if (['GET', 'HEAD'].includes(request.method) && DEMO_HOME_PATH.test(new URL(request.url).pathname)) {
    const demoUrl = new URL(request.url);
    demoUrl.pathname = '/demo/hazem.html';
    request = new Request(demoUrl.href, request);
  }

  if (['GET', 'HEAD'].includes(request.method) && V3_VIEW_PATH.test(new URL(request.url).pathname)) {
    const viewUrl = new URL(request.url);
    viewUrl.pathname = '/v3/';
    request = new Request(viewUrl.href, request);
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
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  }

  return apiNotFound();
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
  async fetch(request, env, ctx) {
    return handleRequest(request, env, globalThis.fetch, ctx);
  }
};
