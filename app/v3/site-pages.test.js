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
test('footer links all five pages; card logos stay out of the footer until card payments work', () => {
  const html = read('index.html');
  pages.forEach((p) => assert.ok(html.includes('href="/v3/' + p + '"'), p));
  assert.doesNotMatch(html, /pay-visa|pay-mastercard|footer-pay/);
  ['pay-visa.svg', 'pay-mastercard.svg'].forEach((f) => {
    const s = read(f);
    assert.match(s, /^<svg /);
    assert.doesNotMatch(s, /href="http|<script|<image/i);
  });
});
test('no draft notes and no "temporary" label are shown on public pages', () => {
  assert.doesNotMatch(read('refund.html'), /مسودة|تنتظر اعتماد/);
  assert.doesNotMatch(read('contact.html'), /مؤقتة/);
  assert.match(read('contact.html'), /<h2>تليجرام<\/h2>/);
});
test('no payment numbers, prices or subscription screens are shown while nothing is for sale', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /id="subscribe"|id="mybooks"|٢٤٩ جنيه/);
  assert.doesNotMatch(html, /externalAccountsTitle|facebook\.com\/me|x\.com\/settings/);
  assert.doesNotMatch(html, /حرس الحدود/);
});
test('sponsors section sits above the footer, uses existing contact channels, shows the official sponsor from the user, and has no payment', () => {
  const html = read('index.html');
  const i = html.indexOf('id="sponsors"');
  assert.ok(i > 0 && i < html.indexOf('<footer class="colophon">'));
  const sec = html.slice(i, html.indexOf('</section>', i));
  assert.match(sec, /<h2 id="sponsorsTitle">الرعاة<\/h2>/);
  assert.match(sec, /mailto:d2157524@gmail\.com\?subject=/);
  assert.match(sec, /https:\/\/t\.me\/kha171976/);
  assert.match(sec, /الراعي الرسمي/);
  assert.match(sec, /أكاديمية مشيرب الرياضية القطرية/);
  assert.match(sec, /src="\/v3\/sponsor-msheireb\.webp"[^>]*alt="[^"]+"/);
  assert.ok(fs.existsSync(path.join(dir, 'sponsor-msheireb.webp')));
  assert.doesNotMatch(sec, /جنيه|\$|iban|InstaPay|دفع|<script|<form/i);
});
test('support dialog shows no payment number and points to the existing contact channels', () => {
  const html = read('index.html');
  const a = html.indexOf('id="supportDialog"');
  const d = html.slice(a, html.indexOf('</dialog>', a));
  assert.doesNotMatch(d, /01001965665|data-reveal-number|data-support-number|إنستا باي|copySupportNumber/);
  assert.match(d, /https:\/\/t\.me\/kha171976/);
  assert.match(d, /mailto:d2157524@gmail\.com/);
  assert.equal((html.match(/showModal\(\)/g) || []).length >= 2, true);
  assert.doesNotMatch(html, /01001965665/);
});
