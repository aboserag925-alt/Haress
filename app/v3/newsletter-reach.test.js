const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const FORM_ID = '8037f6f9-8931-4a8f-b9d8-4ff06dbdcb29';
const FORM_URL = 'https://reach-forms.hostingerusercontent.com/form/' + FORM_ID;
const EMBED = 'https://cdn-reach.hostinger.com/js/embed.js';

function policy(file) {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  const match = source.match(/default-src 'self';[^"\n]*/);
  assert.ok(match, 'Content-Security-Policy is missing from ' + file);
  return match[0];
}

function directive(policyText, name) {
  const found = policyText.split(';').map((part) => part.trim()).find((part) => part.startsWith(name + ' '));
  assert.ok(found, name + ' is missing from the policy');
  return found;
}

test('the newsletter section sits before </main> and carries the Reach form', () => {
  const match = html.match(/<section class="reach-newsletter"[\s\S]*?<\/section>/);
  assert.ok(match, 'the newsletter section is missing');
  assert.ok(match.index < html.indexOf('</main>'), 'the section must come before </main>');
  assert.match(match[0], /dir="rtl"/);
  assert.ok(match[0].includes('data-reach-form="' + FORM_ID + '"'));
  assert.match(match[0], /id="newsletterTitle"/);
});

test('the footer holds the same form in a compact block', () => {
  const footer = html.match(/<footer class="colophon">[\s\S]*?<\/footer>/);
  assert.ok(footer, 'the footer is missing');
  assert.ok(footer[0].includes('reach-newsletter-compact'));
  assert.ok(footer[0].includes('data-reach-form="' + FORM_ID + '"'));
  const forms = html.match(/data-reach-form="/g) || [];
  assert.equal(forms.length, 2, 'exactly two Reach form mounts: the section and the footer');
});

test('the Reach embed loads once, deferred, from the vendor host only', () => {
  const tags = html.match(/<script[^>]*cdn-reach\.hostinger\.com[^>]*>/g) || [];
  assert.equal(tags.length, 1, 'the embed script must appear exactly once');
  assert.ok(tags[0].includes(EMBED));
  assert.match(tags[0], /\bdefer\b/, 'the embed must not block parsing, like every other script on the page');
  assert.doesNotMatch(html, /<script[^>]*reach-forms\.hostingerusercontent\.com/);
});

test('a visitor without JavaScript still gets a direct link to the form', () => {
  assert.match(html, new RegExp('<noscript>[\\s\\S]*?' + FORM_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s\\S]*?</noscript>'));
});

test('the worker and the node server allow the Reach script and frame hosts', () => {
  const worker = policy('src/worker/index.js');
  const server = policy('server/security-headers.js');
  for (const text of [worker, server]) {
    assert.match(directive(text, 'script-src'), /https:\/\/cdn-reach\.hostinger\.com/);
    assert.match(directive(text, 'frame-src'), /https:\/\/reach-forms\.hostingerusercontent\.com/);
    // The embed posts view and submit impressions to reach.hostinger.com, so connect-src has to allow it.
    assert.match(directive(text, 'connect-src'), /https:\/\/reach\.hostinger\.com/);
    assert.match(directive(text, 'script-src'), /'self'/);
    assert.match(directive(text, 'frame-src'), /https:\/\/challenges\.cloudflare\.com/);
  }
  assert.equal(worker, server, 'the worker and the node server must send the same policy');
});
