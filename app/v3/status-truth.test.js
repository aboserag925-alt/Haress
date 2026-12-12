'use strict';
/* The three blocks that report state to the visitor (sections, the audio list, the account block)
   must never claim something they have not checked: not a count of 0 before the list arrives, not
   "loading" forever, and not "Supabase is not configured" when only the health check failed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('./audio-preview.js');

const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');
const html = read('index.html');
const runtime = read('v3-runtime.js');
const archive = read(path.join('archive', 'v3-archive.js'));
const sw = read('sw.js');
const client = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'auth-client.js'), 'utf8');

/* ---- Sections: a request that never answers ends in a message, not in endless loading ---- */

test('every archive asset load has a deadline and a missing module is a failure', () => {
  assert.match(runtime, /function withDeadline\(promise, ms\)/);
  assert.match(runtime, /var ASSET_DEADLINE_MS = \d+;/);
  assert.match(runtime, /await withDeadline\(new Promise\(function \(resolve, reject\)/);
  assert.match(runtime, /if \(!window\.HaressV3Archive \|\| typeof window\.HaressV3Archive\.load !== 'function'\) throw new Error\('archive module missing'\)/);
  // a failed data request must let the next open retry instead of reusing the settled promise
  assert.match(runtime, /if \(loaded === false\) state\.archivePromise = null;/);
});

test('the sections loader cannot leave the loading text behind', () => {
  // no early return that skips the status, and the data request itself has a deadline
  assert.match(archive, /var host = \$\('archiveItems'\);\n    if \(!host\) \{/);
  assert.match(archive, /setTimeout\(function \(\) \{ controller\.abort\(\); \}, 15000\)/);
  assert.match(archive, /return false;/);
  assert.match(archive, /return true;/);
  assert.match(archive, /if \(!host \|\| !data\) \{ status\('archiveStatus'/);
  assert.doesNotMatch(archive, /var host = \$\('archiveItems'\); if \(!host \|\| !data\) return;/);
});

test('the archive script the runtime injects carries the new version', () => {
  assert.match(runtime, /\/v3\/archive\/v3-archive\.js\?v=20261212-truth1/);
});

/* ---- Audio archive: the header count is a real count, or it is not a number ---- */

test('the page does not ship a hardcoded recording count', () => {
  assert.doesNotMatch(html, /id="tgaudioCount">\s*[0-9٠-٩]+\s*</);
  assert.match(html, /id="tgaudioCount"><\/b>/);
});

test('the count reads as loading, unknown, or a real number, never a fake zero', () => {
  assert.equal(A.countLabel('loading'), '…');
  assert.equal(A.countLabel('failed'), '—');
  assert.equal(A.countLabel('ready', 0), '٠');
  assert.equal(A.countLabel('ready', 280), '٢٨٠');
  const src = read('audio-preview.js');
  assert.match(src, /start: function \(\) \{ if \(count\) count\.textContent = countLabel\('loading'\);/);
  assert.match(src, /if \(count\) count\.textContent = countLabel\('ready', items\.length\);/);
  assert.match(src, /if \(count\) count\.textContent = countLabel\('failed'\);/);
});

test('the audio index request has a deadline and the failure is retryable', () => {
  assert.match(read('audio-preview.js'), /AUDIO_TIMEOUT_MS/);
  assert.match(read('audio-preview.js'), /controller\.abort\(\); \}, AUDIO_TIMEOUT_MS\)/);
  assert.match(read('audio-preview.js'), /تعذّر تحميل القائمة الآن\. افتح القسم مرة أخرى للمحاولة\./);
  assert.match(read('audio-preview.js'), /القائمة الحقيقية فارغة، وليست قيد التحميل/);
});

/* ---- Account block: a failed health probe is not a missing configuration ---- */

test('the auth client subscribes without waiting for the health probe', () => {
  assert.match(client, /function subscribe\(onStateChange\)/);
  assert.match(client, /client\.auth\.onAuthStateChange/);
  assert.match(client, /subscribe\(onStateChange\);\n    probe\(\)\.then/);
  // a failed probe reports the real condition, with the config still counted as present
  assert.match(client, /event: 'SERVICE_CHECK_FAILED'/);
  assert.match(client, /configured: true, user: null, event: 'SERVICE_CHECK_FAILED'/);
  assert.doesNotMatch(client, /event: 'CONFIG_ERROR'/);
  // and it cannot hang
  assert.match(client, /PROBE_TIMEOUT_MS/);
  assert.match(client, /controller\.abort\(\); \}, PROBE_TIMEOUT_MS\)/);
  assert.match(client, /probe: probe,/);
});

test('the account block tells the two failures apart', () => {
  assert.match(html, /id="authConfigMissing" class="notice" hidden>إعداد Supabase غير مكتمل:/);
  assert.doesNotMatch(html, /إعداد Supabase غير مكتمل أو الخدمة غير متاحة/);
  assert.match(html, /id="authServiceNotice" class="notice" hidden/);
  assert.match(html, /id="authRetryBtn"/);
  assert.match(runtime, /if\(info\.event==='SERVICE_CHECK_FAILED'\)\{showAuthServiceNotice\(true\);return;\}/);
  assert.match(runtime, /function retryAuthService\(\)/);
  assert.match(runtime, /retryService\.addEventListener\('click', retryAuthService\)/);
  // the retry button exists before the account view is opened for the first time
  assert.match(runtime, /function initAuth\(\) \{\n    renderAuthProviders\(\);\n    var retryService = \$\('authRetryBtn'\);/);
});

test('the account view keeps the login form when only the probe failed', () => {
  // the notice branch runs before state.account is assigned, so the form and the signed-in
  // block are left exactly as the last real auth event left them
  const branch = runtime.indexOf("if(info.event==='SERVICE_CHECK_FAILED')");
  const assign = runtime.indexOf("showAuthServiceNotice(false);state.account=info.user;");
  assert.ok(branch > 0 && assign > branch, 'the notice must not touch the signed-in state');
});

/* ---- The changed scripts are cache-busted, and the service worker follows ---- */

test('changed scripts carry a new version and the shell precache matches the page', () => {
  for (const ref of ['/v3/v3-runtime.js?v=20261212-autoloc1', '/v3/audio-preview.js?v=ap9']) {
    assert.ok(html.includes(ref), ref + ' in index.html');
  }
  assert.ok(sw.includes('/v3/v3-runtime.js?v=20261212-autoloc1'), 'the shell precache follows the page');
  assert.match(runtime, /var AUTH_SRC='\/auth-client\.js\?v=20261212-status1';/);
  assert.ok(read('..' + path.sep + 'admin.html').includes('auth-client.js?v=20261212-status1'));
});
