'use strict';

/**
 * خط النصوص العربي في الموقع (IBM Plex Sans Arabic) كان بيرسم «حتى» على شكل «حق»:
 * قاعدة `rlig` في الخط الرسمي بتحوّل «ت» المتصلة + «ى» إلى الـligature U+FC74
 * («ARABIC LIGATURE TEH WITH ALEF MAKSURA FINAL FORM») ورسمها بيطلع زي «ق».
 * الملفات هنا معدّلة: اتشالت القاعدة دي وحدها بـscripts/ops/fix-plex-yaa-ligature.py،
 * وكل الباقي كما هو (رابطة لام-ألف الإلزامية مثلًا سليمة).
 *
 * الاختبار ده بيثبّت البصمة، فأي رجوع لملف Google Fonts الأصلي هيفشل فورًا بدل ما
 * الغلطة ترجع للموقع من غير ما حد ياخد باله.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const fontsDir = path.join(__dirname, 'fonts');

// بصمات الملفات المعدّلة (بدون قاعدة ت+ى).
const PATCHED = {
  'plex-arabic-400.woff2': 'fd9a25becb8382bec96e6c593d51082d9fcf68759169f7bab7a28ae00b03719a',
  'plex-arabic-500.woff2': '1405366d6618a3eeb1d801334f7041aaf77f9c64d730610d15da58120884de30',
  'plex-arabic-600.woff2': '8a7f0a41752eaec84481c0a3b99ead28c30d24dc3752a2742cecbd1a92448493',
  'plex-arabic-700.woff2': '7fcadcb3ed33f7f78a08703e76bcd087f93838083a89ace73d8b588f0b40fa06'
};

// ملف Google Fonts الرسمي زي ما هو: نفس بصمة النسخة اللي كانت في الموقع قبل الإصلاح.
const UPSTREAM_400 = '4fa3d81d41ab028a1572a3df6edc4c70';

test('خط النصوص العربي في الموقع هو النسخة المعدّلة، مش ملف Google Fonts الأصلي', () => {
  for (const [name, expected] of Object.entries(PATCHED)) {
    const file = path.join(fontsDir, name);
    assert.ok(fs.existsSync(file), name + ' موجود');
    const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(digest, expected, name + ' هو النسخة المعدّلة (بدون رابطة ت+ى)');
  }
  const upstream = crypto.createHash('md5').update(fs.readFileSync(path.join(fontsDir, 'plex-arabic-400.woff2'))).digest('hex');
  assert.notEqual(upstream, UPSTREAM_400, 'ما ينفعش نرجع ملف Google Fonts الأصلي');
});

test('ملفات الخط تُطلب برقم نسخة جديد حتى ما تفضلش نسخة قديمة في كاش المتصفح', () => {
  const css = fs.readFileSync(path.join(__dirname, 'fonts.css'), 'utf8');
  for (const weight of ['400', '500', '600', '700']) {
    assert.match(css, new RegExp('/v3/fonts/plex-arabic-' + weight + '\\.woff2\\?v=20261212-yaa1'));
  }
  const bundle = fs.readFileSync(path.join(__dirname, 'site.css'), 'utf8');
  assert.match(bundle, /plex-arabic-400\.woff2\?v=20261212-yaa1/);
});
