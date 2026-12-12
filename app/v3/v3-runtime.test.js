'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const forbidden = ['app', '.js'].join('');
const concatenatedLegacyPath = /(?:\/app|app)\s*['"]?\s*\+\s*['"]\.js/i;

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    if (entry.isFile() && /\.(?:html|js|css|json)$/i.test(entry.name) && !entry.name.endsWith('.test.js')) return [full];
    return [];
  });
}

test('V3.1 runtime is independent from the legacy application entry point', () => {
  const files = sourceFiles(root);
  assert.ok(files.includes(path.join(root, 'v3-runtime.js')), 'native V3 runtime module must exist');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /\/v3\/v3-runtime\.js/, 'V3.1 page must load its own runtime');
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.equal(source.toLowerCase().includes(forbidden), false,
      path.relative(process.cwd(), file) + ' must not reference the legacy app entry point');
    assert.doesNotMatch(source, concatenatedLegacyPath, 'must not construct the legacy app path from fragments');
  }
});

test('V3.1 adapter is a passive native boundary, not a script loader', () => {
  const adapter = fs.readFileSync(path.join(root, 'v3-adapter.js'), 'utf8');
  assert.doesNotMatch(adapter, /createElement\s*\(\s*['"]script['"]\s*\)/i);
  assert.doesNotMatch(adapter, /\b(?:fetch|importScripts)\s*\(/i);
  assert.match(adapter, /runtime:\s*['"]native['"]/);
});

test('V3 native runtime owns required feature entry points', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(runtime, /register\(['"]\/v3\/sw\.js['"],\s*\{scope:['"]\/v3\/['"]\}\)/, 'V3.1 must register its own scoped service worker');
  for (const marker of [
    'function renderSchedule', 'function navigate', 'function initRadio',
    'function updatePrayerTimes', 'function updateQibla', 'function renderAdhkar',
    'async function loadLibrary', 'async function sendQuestion', 'function initAuth',
    'beforeinstallprompt', 'function scheduleSync'
  ]) assert.ok(runtime.includes(marker), 'missing native feature: ' + marker);
});


test('Reference-led identity loads one active stylesheet and preserves accessible themes', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'site.css'), 'utf8');
  assert.match(html, /href="\/v3\/site\.css\?v=[\w-]+"/);
  assert.doesNotMatch(html, /href="\/v3\/v3\.css"/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /focus-visible/);
  assert.match(css, /:root\[data-theme=dark\]/);
  assert.match(css, /\.discovery-grid\{display:grid;grid-template-columns:repeat\(2,/);
  assert.match(html, /<html lang="ar" dir="rtl"/);
  assert.match(html, /<img src="\/v3\/hero-featured\.jpg\?v=\d+"/);
  assert.match(html, /hero-featured-400\.avif/);
  for (const target of ['sched','prayers','qibla','adhkar','media','q','about','account']) {
    assert.ok(html.includes('data-v3-target="' + target + '"'));
    assert.ok(html.includes('id="' + target + '"'));
  }
});

test('Identity offline shell caches the active stylesheet and project image', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(sw, /'\/v3\/site\.css\?v=[\w-]+'/);
  assert.doesNotMatch(sw, /'\/v3\/royal-v4\.css(?:\?[^']*)?'/);
  assert.match(sw, /'\/v3\/library-media\.js\?v=[\w-]+'/);
  assert.match(sw, /'\/v3\/council\.jpg\?v=\d+'/);
  assert.doesNotMatch(sw, /'\/v3\/v3\.css'/);
<<<<<<< HEAD
  assert.match(sw, /library-v18-20261213-dusk2/);
=======
  assert.match(sw, /library-v11-20261212-adhan2/);
>>>>>>> d4b3669 (تنبيه الأذان: إشعار OneSignal في وقت كل صلاة حسب مكان المشترك)
});

test('V3.1 page has no root base URL and keeps fragment navigation local', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal(html.includes('<base href="/">'), false);
  assert.match(html, /href=["']#main["']/);
});

test('V3 service worker cache namespace is isolated from legacy cleanup', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(sw, /CACHE_NAMESPACE\s*=\s*['"]haress-v3-cache-/);
  assert.doesNotMatch(sw, /CACHE_NAMESPACE\s*=\s*['"]ahl-athar-/);
  assert.match(sw, /key\.indexOf\(CACHE_NAMESPACE\)/);
  assert.equal(sw.includes('ahl-athar-'), false);
});

test('blocked localStorage is handled without throwing during storage access', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(runtime, /function safeStorage\(\)\s*\{\s*try\s*\{\s*return window\.localStorage;\s*\}\s*catch/);
  assert.match(runtime, /function readStore\(key\)/);
  assert.match(runtime, /function store\(key, value\)/);
  assert.doesNotMatch(runtime, /localStorage\.(?:getItem|setItem|length|key)\s*(?:\(|\b)/);
  const vm = require('node:vm');
  const helperStart = runtime.indexOf('  function safeStorage()');
  const helperEnd = runtime.indexOf('  function cairoClock()', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const sandbox = { window: Object.defineProperty({}, 'localStorage', { get() { throw new Error('blocked'); } }) };
  vm.runInNewContext(runtime.slice(helperStart, helperEnd), sandbox);
  assert.equal(sandbox.safeStorage(), null);
  assert.equal(sandbox.readStore('key'), null);
  assert.equal(sandbox.store('key', 'value'), false);
});

test('V3.1 runtime and page remain independent from /app.js', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.equal((html + runtime).includes('/app.js'), false);
});

test('account recovery exposes reset and update actions and handles the recovery event', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const authClient = fs.readFileSync(path.join(root, '..', '..', 'src', 'auth-client.js'), 'utf8');
  for (const id of ['resetPasswordBtn', 'passwordResetPanel', 'newAuthPassword', 'updatePasswordBtn']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing recovery UI element: ' + id);
  }
  assert.match(runtime, /info\.event===['"]PASSWORD_RECOVERY['"]/);
  assert.match(runtime, /\$\(['"]resetPasswordBtn['"]\)\.addEventListener/);
  assert.match(runtime, /\$\(['"]updatePasswordBtn['"]\)\.addEventListener/);
  assert.match(authClient, /auth\.resetPasswordForEmail\(email,\s*\{\s*redirectTo:\s*redirectTo,.*captchaToken/);
  assert.match(authClient, /auth\.updateUser\(\{\s*password:\s*password\s*\}\)/);
});

test('library category and sheikh filters default to all and preserve API-provided categories', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const src = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(html, /id="libraryCategoryFilter"><option value="all">الكل/);
  assert.match(html, /id="librarySheikhFilter"><option value="all">كل الشيوخ/);
  assert.match(src, /state\.lectures\.concat\(state\.media\)/);
  assert.match(src, /unique\(all\.map\(function \(item\) \{ return item\.category; \}\)\.concat\(\['books'\]\)\)/);
});

test('public lecture and library reads use GET only and never attach user or service credentials', () => {
  const helper = fs.readFileSync(path.join(root, 'library-media.js'), 'utf8');
  const src = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(helper, /method: 'GET'/);
  assert.match(src, /fetchList\(window\.fetch\.bind\(window\), api\('\/api\/lectures'\)\)/);
  assert.match(src, /fetchList\(window\.fetch\.bind\(window\), api\('\/api\/library'\)\)/);
  assert.doesNotMatch(helper, /service_role|SUPABASE_SERVICE_ROLE_KEY|authorization:/i);
});

test('lecture cards expose metadata, search and player actions without altering the schedule', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const src = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  for (const id of ['lectureItems', 'lecturesStatus', 'librarySearch', 'librarySearchClear', 'librarySort']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing library UI element: ' + id);
  }
  assert.match(src, /الشيخ: /);
  assert.match(src, /التصنيف: /);
  assert.match(src, /المدة: /);
  assert.match(src, /النوع: /);
  assert.match(src, /var typeKnown = item.content_type/);
  assert.match(src, /typeKnown/);
  assert.match(src, /renderLectures\(\)/);
  assert.match(src, /لا توجد محاضرات منشورة حاليًا/);
});

test('PDF books share the live library search and category filters',()=>{
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const books=fs.readFileSync(path.join(root,'v3-books.js'),'utf8');
  assert.match(html,/id="booksStatus"/);
  assert.match(books,/window.HaressBooksRender = render/);
  assert.match(books,/filters.category !== 'books'/);
  assert.match(books,/book.title, book.scope, book.description/);
  assert.match(books,/credentials: 'omit'/);
});

test('radio never autoplays: init does not call play, only visitor clicks do', () => {
  const src = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.doesNotMatch(src, /sync\(\);\s*playCairo\(\);\s*\n\s*\}/);
  const legacy = fs.readFileSync(path.join(root, '..', 'app.js'), 'utf8');
  assert.doesNotMatch(legacy, /Best-effort autoplay/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /<audio[^>]*\bautoplay\b/i);
});

test('v3 service worker caches the adhan bundle and other page files from outside /v3/', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(sw, /'\/vendor\/adhan\.umd\.min\.js\?v=\d+'/);
  assert.match(html, /<script defer src="\/vendor\/adhan\.umd\.min\.js\?v=\d+"><\/script>/);
  assert.match(sw, /isExternal\(url\.pathname\)/);
<<<<<<< HEAD
  assert.match(sw, /library-v18-20261213-dusk2/);
=======
  assert.match(sw, /library-v11-20261212-adhan2/);
>>>>>>> d4b3669 (تنبيه الأذان: إشعار OneSignal في وقت كل صلاة حسب مكان المشترك)
  assert.ok(fs.existsSync(path.join(root, '..', 'vendor', 'adhan.umd.min.js')));
});

test('public lecture and library requests run in parallel and settle without no-store', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(runtime, /Promise\.all\(\[loadLectures\(\), loadLibrary\(\)\]\)/);
  assert.doesNotMatch(runtime, /fetch\(api\('\/api\/(?:lectures|library)'\),\s*\{\s*cache:\s*['"]no-store['"]/);
  assert.match(runtime, /لا توجد محاضرات منشورة حاليًا/);
  assert.match(runtime, /تعذر تحميل المحاضرات الآن/);
  assert.match(runtime, /تعذر تحميل المكتبة الآن/);
});

test('legacy public lecture and library reads also avoid forced no-store caching', () => {
  const legacy = fs.readFileSync(path.join(root, '..', 'app.js'), 'utf8');
  const runtimeConfig = fs.readFileSync(path.join(root, '..', 'runtime-config.js'), 'utf8');
  assert.doesNotMatch(legacy, /cache:\s*['"]no-store['"]/);
  assert.doesNotMatch(runtimeConfig, /cache:\s*['"]no-store['"]/);
});

test('archive assets stay deferred and media sources are assigned only after an explicit play action', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src="[^"]*\/archive\//);
  assert.match(runtime, /function loadArchiveAssets/);
  assert.match(runtime, /if \(id === 'archive'\) loadArchiveAssets\(\)/);
  assert.match(runtime, /if \(id === 'prayers'\) loadPrayerAudio\(\)/);
  assert.match(html, /id="libraryPlayer"[^>]*hidden/);
  assert.match(runtime, /play\.addEventListener\('click', function \(\) \{ openMediaPlayer/);
  assert.match(runtime, /player\.src = url/);
  assert.match(runtime, /player\.preload = 'metadata'/);
  // A row player must not pull the whole file: the release files run to 80 MB, and preload=auto
  // makes the browser fetch them before the first sound. Metadata only, then stream on play.
  assert.match(runtime, /audio\.preload = 'metadata'/);
  assert.doesNotMatch(runtime, /preload = 'auto'/);
  assert.match(runtime, /function closeMediaPlayer\(\)[\s\S]*?pause\(\)[\s\S]*?removeAttribute\('src'\)[\s\S]*?load\(\)/);
  assert.match(runtime, /progressKey\(item\.id\)/);
  assert.match(runtime, /playbackRate = Number\(this\.value\)/);
  assert.match(runtime, /volume = Number\(this\.value\)/);
  assert.match(runtime, /seekPlayer\(-15\)/);
  assert.match(runtime, /seekPlayer\(15\)/);
  assert.doesNotMatch(runtime, /activateMediaSources|data-src/);
});

test('question section says plainly that contact is optional and answers are published without asker data', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(html, /id="questionNoReply"[^>]*>[\s\S]*وسيلة التواصل اختيارية/);
  assert.match(html, /id="questionNoReply"[^>]*>[\s\S]*لا تُحفظ وسيلة تواصلك في الموقع/);
  assert.match(html, /id="questionNoReply"[^>]*>[\s\S]*لا يحمل اسمًا ولا بريدًا ولا حسابًا/);
  assert.match(runtime, /var contact=\$\(\'questionContact\'\)/);
  assert.doesNotMatch(html, /اعتماد أي رد/);
});

test('public suggestion form validates, posts to the Edge Function and always restores its button', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(html, /id="suggestions"/);
  assert.match(html, /id="sendSuggestionBtn"/);
  assert.match(runtime, /fetch\(api\('\/api\/suggestions'\)/);
  assert.match(runtime, /action:'suggestion'/);
  assert.match(runtime, /finally\s*\{[\s\S]*button\.disabled=false/);
  assert.match(runtime, /تم إرسال اقتراحك بنجاح/);
  assert.match(runtime, /تعذر الاتصال بالخدمة/);
});

test('a hash opens the library scene at the named library', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(runtime, /var LIBRARY_HASH_TARGETS = \{/);
  assert.match(runtime, /function openLibraryFromHash\(\)/);
  assert.match(runtime, /window\.addEventListener\('hashchange', openLibraryFromHash\)/);
  const pairs = { shia: 'shiaBooksSection', documents: 'documentsSection', texts: 'textBooksSection', books: 'bookItems' };
  for (const [key, id] of Object.entries(pairs)) {
    assert.match(runtime, new RegExp(key + ": '" + id + "'"), key + ' points at ' + id);
    assert.match(html, new RegExp('id="' + id + '"'), id + ' exists in the page');
  }
});

/* ---- المواقيت بتظهر تلقائيًا على مكان الزائر من غير إذن تحديد الموقع ---- */

test('المواقيت بتاخد مكان الزائر من العامل من غير طلب إذن الموقع', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(runtime, /fetch\(api\('\/api\/visitor-location'\)/);
  assert.match(runtime, /HaressVisitorLocation/);
  assert.ok(html.indexOf('/v3/visitor-location.js?v=') < html.indexOf('/v3/v3-runtime.js?v='),
    'the shared place module must load before the runtime');
  assert.match(html, /<script defer src="\/v3\/visitor-location\.js\?v=[\w-]+"><\/script>/);
});

test('الصفحة بتفتح على المكان التلقائي مش على طلب إذن الموقع', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  const init = runtime.slice(runtime.indexOf('function init()'), runtime.indexOf("if(document.readyState==='loading')"));
  assert.match(init, /detectAutoLocation\(\)/, 'startup resolves the visitor place automatically');
  assert.doesNotMatch(init, /navigator\.geolocation/, 'startup must not ask the browser for permission');
  assert.doesNotMatch(init, /locate\(\)\s*;/, 'startup must not call the permission-based locate');
  const geolocation = runtime.indexOf('navigator.geolocation');
  assert.ok(geolocation > runtime.indexOf('function locate()'), 'geolocation stays inside the explicit button handler');
  assert.ok(geolocation < runtime.indexOf('function updateQibla()'));
});

test('اختيار الزائر اليدوي بيغلب المكان التلقائي وبيتخزن', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(runtime, /var LOCATION_SOURCE_KEY = 'ahl-athar-location-source'/);
  assert.match(runtime, /function markManualLocation\(\) \{ store\(LOCATION_SOURCE_KEY, 'manual'\); \}/);
  assert.match(runtime, /function applyAutoLocation\(place\) \{\s*if \(!place \|\| locationSource\(\) === 'manual'\) return;/);
  const save = runtime.slice(runtime.indexOf('function saveLocation()'), runtime.indexOf('function locate()'));
  assert.match(save, /markManualLocation\(\)/, 'saving a manual place wins over the automatic one');
  assert.match(runtime, /ahl-athar-latitude/);
  assert.match(runtime, /ahl-athar-longitude/);
  assert.match(runtime, /\$\('autoLocationBtn'\)\.addEventListener\('click',useAutoLocation\)/);
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /id="autoLocationBtn"/);
});

test('القاهرة هي الافتراضي لو مكان الزائر مش متاح', () => {
  const runtime = fs.readFileSync(path.join(root, 'v3-runtime.js'), 'utf8');
  assert.match(runtime, /var CAIRO_FALLBACK = \{ latitude:30\.0444, longitude:31\.2357, timezone:'Africa\/Cairo'/);
  assert.match(runtime, /\.catch\(function \(\) \{ return CAIRO_FALLBACK; \}\)/);
});
