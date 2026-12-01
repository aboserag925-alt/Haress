const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(__dirname, 'subscription-preview.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'v3-runtime.js'), 'utf8');
const P = require('./subscription-preview.js');
test('one confirmed number for both methods', () => {
  assert.equal(P.NUMBER, '01001965665');
  assert.ok(P.NAMES.instapay && P.NAMES.vodafone);
  assert.match(html, /id="subNumber">01001965665</);
});
test('screen is wired but hidden by default, and the nav entry is hidden', () => {
  assert.match(html, /<section id="subscribe" hidden/);
  assert.match(html, /id="t10"[^>]*hidden/);
  assert.match(runtime, /'mybooks','subscribe'\]/);
  assert.match(html, /subscription-preview\.js\?v=/);
});
test('preview has no payment, network or storage code and no invented prices', () => {
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|supabase|stripe|paymob/i);
  const section = html.slice(html.indexOf('id="subscribe"'), html.indexOf('id="subProposed"'));
  assert.doesNotMatch(section, /\d+\s*(دولار|جنيه|USD|EGP|\$)/);
  assert.match(section, /disabled>إرسال التأكيد/);
});
test('four proposed texts are present, contact is a visible placeholder', () => {
  const section = html.slice(html.indexOf('id="subscribe"'), html.indexOf('id="about"'));
  assert.equal((section.match(/class="sub-text"/g) || []).length, 4);
  assert.match(section, /شروط الاستخدام/);
  assert.match(section, /سياسة الاسترجاع والإلغاء/);
  assert.match(section, /رسالة تأكيد التفعيل/);
  assert.match(section, /رسالة رفض الطلب/);
  assert.ok((section.match(/sub-contact-ph/g) || []).length >= 3);
  assert.doesNotMatch(section, /@|t\.me|wa\.me/);
});
test('proposed price table is marked as not approved and separate from plan cards', () => {
  const card = html.slice(html.indexOf('id="subProposed"'), html.indexOf('id="about"'));
  assert.match(card, /مقترح غير معتمد من الشيخ/);
  assert.equal((card.match(/<tbody>[\s\S]*<\/tbody>/)[0].match(/<tr>/g) || []).length, 3);
  assert.match(card, /٢٤٩ ج\.م/);
});

test('bank transfer details: valid IBAN checksum, value only in the preview script, shown only behind the preview flag', () => {
  const fs2 = require('fs'), path2 = require('path');
  const S = require('./subscription-preview.js');
  assert.match(S.IBAN, /^EG\d{27}$/);
  const n = BigInt((S.IBAN.slice(4) + S.IBAN.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55)));
  assert.equal(n % 97n, 1n);
  const dir = path2.join(__dirname, '..', '..');
  const hits = [];
  (function walk(d) { fs2.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'vendor') return;
    const f = path2.join(d, e.name);
    if (e.isDirectory()) return walk(f);
    if (/\.(js|mjs|html|json|md|css)$/.test(e.name) && fs2.readFileSync(f, 'utf8').includes(S.IBAN)) hits.push(path2.relative(dir, f));
  }); })(dir);
  assert.deepEqual(hits, ['app/v3/subscription-preview.js']);
  const html2 = fs2.readFileSync(path2.join(__dirname, 'index.html'), 'utf8');
  assert.match(html2, /<section id="subscribe" hidden/);
  assert.match(html2, /id="subIban"/);
});
