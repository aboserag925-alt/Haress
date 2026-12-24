const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readPage } = require('../page-source');
const dir = __dirname;
const pages = ['about.html', 'contact.html', 'terms.html', 'privacy.html', 'refund.html', 'subscription.html'];
const read = (f) => readPage(path.join(dir, f));
test('each legal page carries its own canonical URL on the official domain', () => {
  const expected = {
    'about.html': '/v3/about',
    'contact.html': '/v3/contact',
    'terms.html': '/v3/terms',
    'privacy.html': '/v3/privacy',
    'refund.html': '/v3/refund',
    'subscription.html': '/v3/subscription'
  };
  pages.forEach((p) => {
    const h = read(p);
    const found = h.match(/<link rel="canonical" href="([^"]+)">/);
    assert.ok(found, p + ' has a canonical link');
    assert.equal(found[1], 'https://horrass96.com' + expected[p]);
  });
});
test('five legal pages exist, are Arabic RTL, and have no external scripts, images or CDN', () => {
  pages.forEach((p) => {
    const h = read(p);
    assert.match(h, /<html lang="ar" dir="rtl">/);
    assert.match(h, /<h1>.+<\/h1>/);
    /* رابط canonical الوحيد المسموح: يشير إلى الصفحة نفسها على النطاق الرسمي، وليس موردًا خارجيًا. */
    assert.doesNotMatch(
      h.replace('<script src="/v3/app-mode.js"></script>', '').replace(/<link rel="canonical"[^>]*>/, ''),
      /<script|<img|<link[^>]+href="https?:/i
    );
  });
});
test('contact page has the temporary Telegram handle and the official email as a mailto link', () => {
  const h = read('contact.html');
  assert.match(h, /https:\/\/t\.me\/kha171976/);
  assert.match(h, /id="contactEmail"[^>]*><a href="mailto:d2157524@gmail\.com">d2157524@gmail\.com<\/a>/);
  assert.doesNotMatch(h, /يُضاف قريبًا/);
  assert.match(h, /البريد الإلكتروني/);
});
/* صفحة الاشتراك متوقفة مؤقتًا أثناء مراجعة Google Play (src/worker/subscription-paused.js):
   ملفها باقٍ كما هو، لكن لا صفحة تشير إليها. الإرجاع: أعد الرابط إلى هذه القائمة. */
const PAUSED_PAGES = ['subscription.html'];
const linked = (p) => pages.filter((o) => o !== p && !PAUSED_PAGES.includes(o));
test('pages link to each other and carry no price, IBAN or payment number', () => {
  pages.forEach((p) => {
    const h = read(p);
    linked(p).forEach((o) => assert.ok(h.includes('/v3/' + o), p + ' links ' + o));
    assert.doesNotMatch(h, /iban|01001965665/i);
  });
});
test('no page links to the paused subscription page', () => {
  pages.forEach((p) => {
    assert.doesNotMatch(read(p), /href="\/v3\/subscription\.html"/, p + ' still links the paused page');
  });
});
test('no visible control opens the payment card while payments are paused', () => {
  /* الصفحة وحدها، لا سكربتاتها: ملفات JS تذكر اسم الإجراء لأنها تعالجه. */
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /data-csp-action="support-dialog"/, 'a support/payment button is still rendered');
  assert.match(html, /<dialog[^>]*\shidden[^>]*id="supportDialog"/, 'the support dialog must stay closed');
});
test('footer links every live page; card logos stay out of the footer until card payments work', () => {
  const html = read('index.html');
  linked('index.html').forEach((p) => assert.ok(html.includes('href="/v3/' + p + '"'), p));
  assert.doesNotMatch(html, /href="\/v3\/subscription\.html"/);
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
  assert.ok(i > html.indexOf('</main>') - 4000 && i < html.indexOf('</main>'));
  const sec = html.slice(i, html.indexOf('</section>', i));
  assert.match(sec, /<h2 id="sponsorsTitle">الرعاة<\/h2>/);
  assert.match(sec, /mailto:d2157524@gmail\.com\?subject=/);
  assert.match(sec, /https:\/\/t\.me\/kha171976/);
  assert.match(sec, /<ul class="sponsor-grid">\s*<li class="sponsor-tile"><img [^>]*alt="نادي مشيرب الرياضي"[^>]*><\/li>\s*<\/ul>/);
  assert.doesNotMatch(sec, /<span/);
  assert.doesNotMatch(sec, /الراعي الرسمي|شكرًا|sponsor-card|sponsor-label|sponsor-item/);
  assert.match(sec, /نادي مشيرب الرياضي/);
  assert.match(sec, /src="\/v3\/sponsor-msheireb\.webp"[^>]*alt="[^"]+"/);
  assert.ok(fs.existsSync(path.join(dir, 'sponsor-msheireb.webp')));
  assert.doesNotMatch(sec, /جنيه|\$|iban|InstaPay|دفع|<script|<form/i);
});
test('sponsors link is in the top nav, the side index and the drawer, and opens its own view', () => {
  const html = read('index.html');
  assert.equal((html.match(/data-v3-target="sponsors"/g) || []).length, 3);
  assert.doesNotMatch(html, /data-scroll-to="sponsors"/);
  assert.match(html, /<section id="sponsors" hidden/);
  assert.match(read('v3-runtime.js'), /'suggestions','sponsors'/);
  assert.match(html, /<nav class="primary-links"[^>]*>.*data-v3-target="sponsors">الرعاة<\/button><\/nav>/);
  assert.match(html, /<nav class="v4-mobile-nav"[^>]*><a href="\/v3\/" aria-current="page"><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg><span>الرئيسية<\/span><\/a>/);
});
test('mobile drawer: hamburger, ask button, real sections incl. sponsors, close controls', () => {
  const fs2 = require('fs'), path2 = require('path');
  const html = readPage(path.join(__dirname, 'index.html'));
  const js = fs2.readFileSync(path2.join(__dirname, 'drawer.js'), 'utf8');
  assert.match(html, /id="drawerOpen"[^>]*aria-controls="siteDrawer"/);
  const d = html.slice(html.indexOf('id="siteDrawer"'));
  assert.match(d, /class="drawer-ask"[^>]*data-v3-target="q">اكتب سؤالك/);
  assert.match(d, /data-v3-target="sponsors">الرعاة/);
  for (const id of ['sched', 'media', 'about', 'suggestions']) assert.match(d, new RegExp('drawer-link"[^>]*data-v3-target="' + id + '"'));
  assert.equal((d.match(/data-drawer-close/g) || []).length, 2);
  assert.match(js, /Escape/);
  assert.match(html, /v4-mobile-nav/);
});
test('payment compliance: two plans, one price line each, no fees, 90 days, 5 working days, same card, and no gateway claim before it is live', () => {
  const terms = read('terms.html'), sub = read('subscription.html'), refund = read('refund.html'), priv = read('privacy.html');
  [terms, sub].forEach((h) => { assert.match(h, /٥ دولارات أمريكية \(5 USD\)/); assert.match(h, /٥٠ دولارًا أمريكيًا \(50 USD\)/); assert.doesNotMatch(h, /جنيه|EGP|٢٤٩|249/); assert.match(h, /ولا (نضيف|تُضاف)[^.]*رسوم/); assert.doesNotMatch(h, /Paymob/); assert.match(h, /الدفع الإلكتروني[^.]*(قادم|لم يُشغَّل|غير مفعّل)/); assert.match(h, /href="\/v3\/privacy\.html"/); });
  assert.match(refund, /٩٠ يومًا/); assert.match(refund, /٥ أيام عمل/); assert.match(refund, /نفس البطاقة أو المحفظة/);
  assert.match(refund, /بخطتين/);
  assert.match(priv, /الدفع الإلكتروني/);
  assert.doesNotMatch(priv, /Paymob/);
  assert.doesNotMatch(refund, /ضمان رضا (كامل|مطلق)|استرجاع (مضمون|تلقائي) /);
});
test('terms page covers service nature, subscription, conduct, IP, liability, changes and Egyptian law', () => {
  const terms = read('terms.html');
  ['طبيعة الخدمة', 'الحساب', 'الاشتراك وما يمنحه', 'السعر والدفع', 'مدة الاشتراك والتجديد', 'الإلغاء', 'الاسترجاع والإلغاء', 'سلوك المستخدم', 'الملكية الفكرية', 'حدود المسؤولية', 'التعديلات', 'القانون المصري'].forEach((s) => assert.ok(terms.includes(s), 'terms missing ' + s));
  assert.match(terms, /لا يتجدد الاشتراك تلقائيًا/);
  assert.match(terms, /٩٠ يومًا/);
  assert.match(terms, /٥ أيام عمل/);
  assert.match(terms, /لا نضيف عليه أي رسوم/);
  assert.match(terms, /لا تصل إلى الموقع ولا نحفظها/);
  assert.match(terms, /href="\/v3\/refund.html"/);
  /* صفحة الاشتراك متوقفة مؤقتًا: نص الشروط باقٍ، والرابط إليها مرفوع. */
  assert.doesNotMatch(terms, /href="\/v3\/subscription.html"/);
  assert.match(terms, /href="\/v3\/privacy.html"/);
  assert.doesNotMatch(terms, /جنيه|EGP|٢٤٩|249/);
});
test('refund page states the window, the accepted and refused cases, the request route and the response time', () => {
  const refund = read('refund.html');
  ['مدة السماح', 'الحالات التي نرد فيها المبلغ كاملًا', 'الحالات التي لا يُقبل فيها الطلب', 'الطلبات الأخرى', 'الاستبدال', 'الإلغاء', 'كيف تطلب الاسترجاع', 'مدة الرد وطريقة رد المبلغ'].forEach((s) => assert.ok(refund.includes(s), 'refund missing ' + s));
  assert.match(refund, /٩٠ يومًا/);
  assert.match(refund, /٥ أيام عمل/);
  assert.match(refund, /نفس البطاقة أو المحفظة/);
  assert.match(refund, /لا نقتطع رسومًا/);
  assert.match(refund, /href="\/v3\/contact.html"/);
  assert.match(refund, /href="\/v3\/terms.html"/);
  assert.doesNotMatch(refund, /جنيه|EGP|٢٤٩|249/);
});
test('the subscription (payment) page links both legal pages the payment gateway reviews', () => {
  const sub = read('subscription.html');
  assert.match(sub, /href="\/v3\/terms.html"/);
  assert.match(sub, /href="\/v3\/refund.html"/);
  assert.match(sub, /<h2>بياناتك والدفع<\/h2>/);
});

test('Daily design keeps shortcut names beside decorative icons', () => {
  const html = read('index.html');
  const shortcuts = html.split('<div class="daily-links">')[1].split('</div>')[0];
  const labels = [...shortcuts.matchAll(/class="yawmi-icon-label">([^<]+)</g)].map((match) => match[1]);
  assert.deepEqual(labels, ['الحديث', 'الأذكار', 'الكتب', 'الدروس', 'العظماء']);
  assert.equal((shortcuts.match(/aria-hidden="true" focusable="false"/g) || []).length, labels.length);
  assert.ok(html.indexOf('id="prayerScheduleTitle"') < html.indexOf('class="prayer-location scene-card"'));
  const sw = read('sw.js');
  assert.ok(html.includes('<span class="brand-seal">'), 'the header carries the «حارس» seal inline');
  ['yawmi-portrait.webp'].forEach((asset) => {
    assert.ok(html.includes('/v3/' + asset));
    assert.ok(sw.includes('/v3/' + asset));
  });
});
