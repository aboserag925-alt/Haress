// واجهة مساعد حارس: النطاق، وتنظيف السؤال، ورسالة حد الاستخدام، واختيار الصوت العربي.
// الاختبارات على الدوال النقية بلا DOM، وفحص الملف نفسه في نقطتين تخصّان الأمان والتحميل.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const chat = require('./assistant-chat.js');

test('النطاق: «المكتبة الشيعية» الظاهرة تعني نطاقها وحده', () => {
  const hidden = { getElementById: () => ({ hidden: true, offsetParent: null }) };
  const shown = { getElementById: () => ({ hidden: false, offsetParent: {} }) };
  /* القسم بيشيل hidden لما بياناته تحمّل حتى في الرئيسية: الحكم للظهور الفعلي. */
  const offscreen = { getElementById: () => ({ hidden: false, offsetParent: null }) };
  assert.equal(chat.pickScope(hidden), 'site');
  assert.equal(chat.pickScope(shown), 'shia');
  assert.equal(chat.pickScope(offscreen), 'site');
  assert.equal(chat.pickScope({ getElementById: () => null }), 'site');
  assert.equal(chat.pickScope(null), 'site');
});

test('السؤال يُنظَّف ويُقصّ عند الحد الذي يقبله العامل', () => {
  assert.equal(chat.cleanQuestion('  فين   تسجيل صحيح مسلم؟  '), 'فين تسجيل صحيح مسلم؟');
  assert.equal(chat.cleanQuestion(null), '');
  assert.equal(chat.cleanQuestion('ا'.repeat(900)).length, 400);
});

test('رسالة حد الاستخدام بالثواني والدقايق', () => {
  assert.equal(chat.retryText(30), 'جرّب تاني بعد 30 ثانية.');
  assert.equal(chat.retryText(600), 'جرّب تاني بعد 10 دقيقة.');
  assert.equal(chat.retryText(0), 'جرّب تاني بعد 1 ثانية.');
});

test('اختيار الصوت: ar-EG أولًا ثم أي صوت عربي ثم صوت المتصفح', () => {
  const voices = [
    { lang: 'en-US', name: 'English' },
    { lang: 'ar-SA', name: 'Arabic SA' },
    { lang: 'ar-EG', name: 'Arabic EG' }
  ];
  assert.equal(chat.arabicVoice(voices).name, 'Arabic EG');
  assert.equal(chat.arabicVoice([{ lang: 'en-US' }, { lang: 'ar-SA' }]).lang, 'ar-SA');
  assert.equal(chat.arabicVoice([{ lang: 'en-US' }]), null);
  assert.equal(chat.arabicVoice(null), null);
});

test('الروابط: https أو مسار داخلي فقط، والباقي لا يُرسم', () => {
  assert.equal(chat.safeHref('/v3/library'), '/v3/library');
  assert.equal(chat.safeHref('https://www.youtube.com/watch?v=abc'), 'https://www.youtube.com/watch?v=abc');
  assert.equal(chat.safeHref('javascript:alert(1)'), '');
  assert.equal(chat.safeHref('http://example.com'), '');
  assert.equal(chat.safeHref('//evil.example'), '');
  assert.equal(chat.sourceLine({ kind: 'كتاب', title: 'صحيح البخاري' }), 'كتاب: صحيح البخاري');
});

test('شرائح الأسئلة الجاهزة: بين ٤ و٦، وكلها أسئلة عن الموقع', () => {
  assert.ok(chat.SUGGESTIONS.length >= 4 && chat.SUGGESTIONS.length <= 6);
  chat.SUGGESTIONS.forEach((suggestion) => {
    assert.ok(suggestion.trim().length > 5);
  });
  assert.equal(chat.ASK_URL, '/api/assistant/ask');
  assert.match(chat.TEXT.note, /مش بيفتي/);
});

test('داخل التطبيق: شريحة الاشتراك تختفي، وعلى الويب تفضل', () => {
  const appDoc = { documentElement: { getAttribute: (name) => (name === 'data-haress-app' ? 'true' : null) } };
  const webDoc = { documentElement: { getAttribute: () => null } };
  assert.equal(chat.appMode(appDoc), true);
  assert.equal(chat.appMode(webDoc), false);
  const inApp = chat.suggestionsFor(true);
  const onWeb = chat.suggestionsFor(false);
  assert.equal(onWeb.length, chat.SUGGESTIONS.length);
  assert.equal(inApp.length, chat.SUGGESTIONS.length - 1);
  assert.ok(inApp.every((text) => text.indexOf('أشترك') < 0));
  assert.ok(onWeb.some((text) => text.indexOf('أشترك') >= 0));
});

test('زرار «سيء» يبعت رقم السطر وحده لمسار التقييم', () => {
  assert.equal(chat.FEEDBACK_URL, '/api/assistant/feedback');
  assert.match(chat.TEXT.bad, /سيء/);
  const source = fs.readFileSync(path.join(__dirname, 'assistant-chat.js'), 'utf8');
  assert.match(source, /JSON\.stringify\(\{ id: logId \}\)/, 'التقييم ما يبعتش غير المعرّف');
});

test('الوحدة تُحمَّل في صفحة حقيقية: التهيئة لا تنفجر بلا DOM كامل', () => {
  // نسخة قارئ Play تُنهي التهيئة من أول سطر، فتكفي لفحص أن الوحدة تصل إلى الجذر الصحيح.
  const before = globalThis.document;
  globalThis.document = {
    readyState: 'complete',
    getElementById: () => null,
    documentElement: { getAttribute: () => 'true' }
  };
  try {
    delete require.cache[require.resolve('./assistant-chat.js')];
    const fresh = require('./assistant-chat.js');
    assert.equal(typeof fresh.init, 'function');
    assert.equal(fresh.SUGGESTIONS.length >= 4, true);
  } finally {
    if (before === undefined) delete globalThis.document;
    else globalThis.document = before;
    delete require.cache[require.resolve('./assistant-chat.js')];
  }
});

test('الواجهة تبني العناصر بلا HTML من نص، وتُحمَّل من الصفحة', () => {
  const source = fs.readFileSync(path.join(__dirname, 'assistant-chat.js'), 'utf8');
  assert.ok(!/innerHTML\s*=\s*['"`][^'"`]/.test(source), 'لا HTML من نص');
  assert.ok(!/insertAdjacentHTML|outerHTML\s*=/.test(source), 'لا HTML من نص');
  assert.match(source, /textContent/, 'النصوص تُكتب بـtextContent');

  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  assert.match(html, /<script defer src="\/v3\/assistant-chat\.js\?v=/);
  // التنسيق داخل حزمة site.css (طلب واحد بدل ملف منفصل).
  assert.ok(fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'build', 'build-v3-css.mjs'), 'utf8').includes("'assistant-chat.css'"));
});
