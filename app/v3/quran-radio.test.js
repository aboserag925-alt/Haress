const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const runtime = fs.readFileSync(path.join(dir, 'v3-runtime.js'), 'utf8');

test('إذاعة القرآن الكريم: زر تشغيل/إيقاف واحد في الشريط العلوي، بلا بطاقة ولا لوحة', () => {
  assert.equal((html.match(/id="quranRadioButton"/g) || []).length, 1);
  assert.match(html, /<button class="radio-launch" id="quranRadioButton" type="button" aria-pressed="false"/);
  assert.ok(html.indexOf('id="quranRadioButton"') < html.indexOf('<main id="main">'), 'الزر في الشريط العلوي فوق الهيرو');
  assert.match(html, /<audio id="quranRadioAudio"[^>]*hidden/);
  assert.doesNotMatch(html, /quranRadioPanel|dailyQuranRadio|quranRadioStation|quranRadioMute|quranRadioOpen/);
});

test('الإذاعة تُقرأ من نفس أصل الموقع، فلا محتوى مختلط ولا مصدر خارجي في الصفحة', () => {
  assert.match(runtime, /QURAN_RADIO_STREAM = '\/api\/quran-radio'/);
  assert.doesNotMatch(runtime, /radiojar\.com/);
  assert.doesNotMatch(html, /radiojar\.com/);
});

test('الزر يعلن حالته لقارئ الشاشة وحده', () => {
  assert.match(runtime, /setAttribute\('aria-pressed', String\(on\)\)/);
  assert.match(html, /id="quranRadioStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /<p class="sr-only" id="quranRadioStatus"/);
});

test('زر الإذاعة يبقى ظاهرًا على الرئيسية اليومية في الموبايل', () => {
  const nudge = fs.readFileSync(path.join(dir, 'nudge-v4.css'), 'utf8');
  assert.doesNotMatch(nudge, /#quranRadioButton/);
  assert.match(nudge, /body:has\(\.daily-home:not\(\[hidden\]\)\) \.masthead \.primary-links\{display:none!important\}/);
});

test('هيكل التطبيق القديم app/ يحمل نفس الزر الواحد، بلا لوحة ولا محطة', () => {
  const legacy = fs.readFileSync(path.join(dir, '..', 'index.html'), 'utf8');
  assert.equal((legacy.match(/id="quranRadioButton"/g) || []).length, 1);
  assert.match(legacy, /<button class="tab radio-tab" id="quranRadioButton"[^>]*aria-pressed="false"/);
  assert.match(legacy, /<audio id="quranRadioAudio"[^>]*hidden/);
  assert.doesNotMatch(legacy, /quranRadioPanel|quranRadioStation|quranRadioMute|quranRadioOpen/);
  const legacyApp = fs.readFileSync(path.join(dir, '..', 'app.js'), 'utf8');
  assert.doesNotMatch(legacyApp, /quranRadioPanel|quranRadioStation|quranRadioMute|quranRadioOpen/);
  assert.match(legacyApp, /https:\/\/horrass96\.com\/api\/quran-radio/);
});
