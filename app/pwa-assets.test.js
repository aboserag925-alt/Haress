'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appDirectory = __dirname;
const html = fs.readFileSync(path.join(appDirectory, 'index.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(appDirectory, 'manifest.json'), 'utf8'));

test('provides an iOS home-screen icon and supported PWA metadata', function () {
  assert.match(html, /name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon\.png(?:\?v=\d+)?"/);

  const icon = fs.readFileSync(path.join(appDirectory, 'apple-touch-icon.png'));
  assert.deepEqual([...icon.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(icon.readUInt32BE(16), 180);
  assert.equal(icon.readUInt32BE(20), 180);
  assert.ok(manifest.icons.some(function (entry) {
    return entry.src === 'apple-touch-icon.png' &&
      entry.sizes === '180x180' &&
      entry.type === 'image/png';
  }));
});

test('all PWA manifest and offline-cache files exist within the app', function () {
  assert.equal(manifest.start_url, './index.html');
  assert.equal(manifest.scope, './');
  for (const entry of manifest.icons) {
    assert.ok(fs.existsSync(path.join(appDirectory, entry.src)), entry.src);
  }

  const worker = fs.readFileSync(path.join(appDirectory, 'sw.js'), 'utf8');
  for (const asset of ['./index.html', './manifest.json', './icon.svg']) {
    assert.ok(worker.includes("'" + asset + "'"), asset);
    assert.ok(fs.existsSync(path.join(appDirectory, asset.replace(/^\.\//, ''))), asset);
  }
});

test('v3 precache references the same asset versions as its page', function () {
  const v3Directory = path.join(appDirectory, 'v3');
  const worker = fs.readFileSync(path.join(v3Directory, 'sw.js'), 'utf8');
  const page = fs.readFileSync(path.join(v3Directory, 'index.html'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  const shell = require('node:vm').runInNewContext(worker + '\nSHELL;', {
    self: { addEventListener() {} },
  });
  const base = new URL('https://precache.test/v3/');
  const pageReferences = new Map();

  for (const [, tag] of page.matchAll(/<[a-z][\w:-]*\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    for (const [, attribute, , value] of tag.matchAll(/\s(src|href|srcset|imagesrcset)\s*=\s*(["'])(.*?)\2/gis)) {
      const candidates = /srcset$/i.test(attribute)
        ? value.split(',').map((candidate) => candidate.trim().split(/\s+/)[0])
        : [value.trim()];
      for (const candidate of candidates) {
        if (!candidate || candidate.startsWith('#')) continue;
        const url = new URL(candidate.replace(/&amp;/g, '&'), base);
        if (url.origin !== base.origin) continue;
        if (!pageReferences.has(url.pathname)) pageReferences.set(url.pathname, new Set());
        pageReferences.get(url.pathname).add(url.searchParams.get('v'));
      }
    }
  }

  // Entries the page never links itself: the worker serves them, or the manifest asks for them.
  const exceptions = new Map([
    ['/v3/', 'Canonical entry point for offline navigation'],
    ['/v3/index.html', 'Offline navigation fallback'],
    ['/v3/council.jpg?v=20261128', 'Retained legacy image URL for older clients'],
    ['/v3/offline.html', 'Offline fallback page the worker serves, never linked from the page'],
    ['/icons/icon-192.png', 'Manifest icon precached without a version query so it resolves offline'],
  ]);
  assert.ok(shell.length > 0, 'SHELL must not be empty');
  for (const asset of shell) {
    const url = new URL(asset, base);
    assert.equal(url.origin, base.origin, `SHELL entry must be local: ${asset}`);
    if (exceptions.has(asset)) continue;
    const versions = pageReferences.get(url.pathname);
    if (!versions) {
      assert.ok(exceptions.has(asset), `SHELL entry not referenced in v3/index.html: ${asset}`);
    } else {
      assert.deepEqual([...versions], [url.searchParams.get('v')],
        `SHELL asset version differs from v3/index.html: ${asset}`);
    }
  }
});
