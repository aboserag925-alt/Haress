'use strict';

/*
 * Read a page the way a browser sees it.
 *
 * These tests assert on the source a page carries: which buttons exist, which handlers it binds,
 * which styles it ships. Since the CSP work moved each page's inline <script> and <style> into
 * files next to it (the policy has no 'unsafe-inline'), the source a test needs is the page plus
 * those local files, in the order the browser loads them. Remote URLs and root-absolute paths are
 * skipped, so nothing outside this checkout is read.
 */
const fs = require('fs');
const path = require('path');

function readPage(file) {
  const dir = path.dirname(file);
  const html = fs.readFileSync(file, 'utf8');
  const parts = [html];
  const seen = new Set();
  const take = (ref) => {
    if (!ref || /^([a-z]+:)?\/\//i.test(ref) || ref.startsWith('/')) return;
    const clean = ref.split('?')[0].split('#')[0];
    const target = path.join(dir, clean);
    if (seen.has(target) || !fs.existsSync(target)) return;
    seen.add(target);
    parts.push(fs.readFileSync(target, 'utf8'));
  };
  for (const match of html.matchAll(/<script[^>]+src="([^"]+)"/g)) take(match[1]);
  for (const match of html.matchAll(/<link[^>]+href="([^"]+\.css[^"]*)"/g)) take(match[1]);
  return parts.join('\n');
}

module.exports = { readPage };
