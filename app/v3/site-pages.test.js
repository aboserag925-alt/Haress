const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const pages = ['about.html', 'contact.html', 'terms.html', 'privacy.html', 'refund.html'];
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
test('five legal pages exist, are Arabic RTL, and have no external scripts, images or CDN', () => {
  pages.forEach((p) => {
    const h = read(p);
    assert.match(h, /<html lang="ar" dir="rtl">/);
    assert.match(h, /<h1>.+<\/h1>/);
    assert.doesNotMatch(h, /<script|<img|<link[^>]+href="https?:/i);
  });
});
test('contact page has the temporary Telegram handle and the official email as a mailto link', () => {
  const h = read('contact.html');
  assert.match(h, /https:\/\/t\.me\/kha171976/);
  assert.match(h, /id="contactEmail"[^>]*><a href="mailto:d2157524@gmail\.com">d2157524@gmail\.com<\/a>/);
  assert.doesNotMatch(h, /يُضاف قريبًا/);
  assert.match(h, /البريد الإلكتروني/);
});
test('pages link to each other and carry no price, IBAN or payment number', () => {
  pages.forEach((p) => {
    const h = read(p);
    pages.filter((o) => o !== p).forEach((o) => assert.ok(h.includes('/v3/' + o), p + ' links ' + o));
    assert.doesNotMatch(h, /iban|01001965665|٢٤٩|249/i);
  });
});
test('footer links all five pages and shows local Visa and Mastercard SVGs', () => {
  const html = read('index.html');
  pages.forEach((p) => assert.ok(html.includes('href="/v3/' + p + '"'), p));
  assert.match(html, /src="\/v3\/pay-visa\.svg"/);
  assert.match(html, /src="\/v3\/pay-mastercard\.svg"/);
  ['pay-visa.svg', 'pay-mastercard.svg'].forEach((f) => {
    const s = read(f);
    assert.match(s, /^<svg /);
    assert.doesNotMatch(s, /href="http|<script|<image/i);
  });
});
test('price appears only inside the hidden subscription preview section', () => {
  const html = read('index.html');
  const start = html.indexOf('<section id="subscribe" hidden');
  const end = html.indexOf('</section>', start);
  const outside = html.slice(0, start) + html.slice(end);
  assert.doesNotMatch(outside, /٢٤٩ جنيه/);
  assert.ok(html.slice(start, end).includes('٢٤٩ جنيهًا'));
});
