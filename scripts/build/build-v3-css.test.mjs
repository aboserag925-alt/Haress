import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from './build-v3-css.mjs';

const v3 = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'app', 'v3');

test('app/v3/site.css is the current bundle of the v3 stylesheets (run scripts/build-v3-css.mjs)', () => {
  assert.equal(readFileSync(join(v3, 'site.css'), 'utf8'), buildBundle());
});

test('every self-hosted font and hero image the page references exists', () => {
  const html = readFileSync(join(v3, 'index.html'), 'utf8') + readFileSync(join(v3, 'site.css'), 'utf8');
  const refs = new Set([...html.matchAll(/\/v3\/((?:fonts\/)?[\w.-]+\.(?:woff2|avif|webp|svg))/g)].map(m => m[1]));
  assert.ok(refs.size >= 8);
  for (const ref of refs) assert.ok(existsSync(join(v3, ref)), ref + ' is missing');
});

test('the page no longer depends on Google Fonts or blocking head scripts', () => {
  const html = readFileSync(join(v3, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/);
  assert.doesNotMatch(html.replace('<script src="/v3/app-mode.js"></script>', ''), /<script src=/);
});
