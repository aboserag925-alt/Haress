const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const FB = 'https://www.facebook.com/khttab.negmeldeen';
test('Facebook follow section exists with the canonical page link, opening safely in a new tab', () => {
  const m = html.match(/<aside class="fb-follow"[\s\S]*?<\/aside>/);
  assert.ok(m, 'fb-follow section missing');
  assert.match(m[0], /تابعنا على فيسبوك/);
  assert.ok(m[0].includes('href="' + FB + '"'));
  assert.match(m[0], /target="_blank" rel="noopener noreferrer"/);
});
test('footer links to Facebook and no Facebook script or iframe loads', () => {
  const f = html.match(/<footer class="colophon">[\s\S]*?<\/footer>/)[0];
  assert.ok(f.includes('href="' + FB + '"'));
  assert.doesNotMatch(html, /connect\.facebook\.net|<iframe[^>]+facebook/i);
});
