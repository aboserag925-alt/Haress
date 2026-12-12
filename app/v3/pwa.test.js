'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appRoot = path.join(__dirname, '..');
const v3Root = __dirname;
const html = fs.readFileSync(path.join(v3Root, 'index.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(v3Root, 'manifest.json'), 'utf8'));
const worker = fs.readFileSync(path.join(v3Root, 'sw.js'), 'utf8');
const offline = fs.readFileSync(path.join(v3Root, 'offline.html'), 'utf8');
const assetLinks = JSON.parse(fs.readFileSync(path.join(appRoot, '.well-known', 'assetlinks.json'), 'utf8'));

function appFile(url) {
  return path.join(appRoot, url.replace(/^\//, '').split('?')[0]);
}

test('v3 manifest describes an installable app rooted at /v3/', function () {
  assert.equal(manifest.id, '/v3/');
  assert.equal(manifest.name, 'استراحة أهل الأثر');
  assert.equal(manifest.short_name, 'استراحة أهل الأثر');
  assert.equal(manifest.start_url, '/v3/');
  assert.equal(manifest.scope, '/v3/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.lang, 'ar');
  assert.equal(manifest.dir, 'rtl');
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);

  const sizes = manifest.icons.filter(function (icon) { return icon.purpose !== 'maskable'; })
    .map(function (icon) { return icon.sizes; });
  assert.ok(sizes.includes('192x192'), 'needs a 192x192 icon');
  assert.ok(sizes.includes('512x512'), 'needs a 512x512 icon');
  assert.ok(manifest.icons.some(function (icon) { return icon.purpose === 'maskable'; }), 'needs a maskable icon');

  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(appFile(icon.src)), icon.src);
  }
});

test('v3 page carries the install and iOS home-screen metadata', function () {
  assert.match(html, /<link rel="manifest" href="\/v3\/manifest\.json/);
  assert.match(html, /name="theme-color" content="#F6F2E9"/);
  assert.equal((html.match(/name="theme-color"/g) || []).length, 1, 'one theme-color only');
  assert.match(html, /name="mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="استراحة أهل الأثر"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180"/);
});

test('service worker pre-caches the shell plus the offline page', function () {
  assert.match(worker, /var CACHE_NAMESPACE = 'haress-v3-cache-';/);
  for (const entry of ['/v3/', '/v3/index.html', '/v3/offline.html', '/icons/icon-192.png']) {
    assert.ok(worker.includes("'" + entry + "'"), entry);
  }
  assert.match(worker, /cache\.match\('\/v3\/offline\.html'\)/);
  assert.ok(fs.existsSync(path.join(v3Root, 'offline.html')));
});

test('offline page is self-contained and branded', function () {
  assert.match(offline, /dir="rtl"/);
  assert.match(offline, /لا يوجد اتصال بالإنترنت/);
  assert.match(offline, /\/icons\/icon-192\.png/);
  assert.equal((offline.match(/(?:src|href)="https?:\/\//g) || []).length, 0, 'no remote assets');
});

test('digital asset links point at the Android package', function () {
  assert.ok(Array.isArray(assetLinks) && assetLinks.length > 0);
  const target = assetLinks[0].target;
  assert.deepEqual(assetLinks[0].relation, ['delegate_permission/common.handle_all_urls']);
  assert.equal(target.namespace, 'android_app');
  assert.equal(target.package_name, 'com.horass96.haress');
  assert.ok(target.sha256_cert_fingerprints.length > 0);
  for (const fingerprint of target.sha256_cert_fingerprints) {
    assert.match(fingerprint, /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  }
});
