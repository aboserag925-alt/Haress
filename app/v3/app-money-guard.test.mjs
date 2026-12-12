/*
 * حارس: لا شيء عن الاشتراك أو السعر أو الدفع يظهر داخل التطبيق.
 *
 * التطبيق (TWA، الحزمة com.horass96.haress) يفتح play.horrass96.com، وهذا المضيف يخدم
 * صفحات /v3/ بعد حذف كل عنصر [data-haress-web-only] وكل رابط إلى مسار ممنوع
 * (src/worker/play-reader.js). أي نص يبقى بعد هذا الحذف يراه مراجع جوجل، فلا يجوز أن
 * يذكر اشتراكًا أو سعرًا أو دفعًا.
 *
 * هذا الاختبار يحاكي حذف القارئ على كل صفحة ثابتة في app/v3، ويفشل إذا ظهرت كلمة من
 * كلمات المال في نص يراه المستخدم داخل التطبيق. الاستثناء الوحيد privacy.html: سياسة
 * الخصوصية المطلوبة في Data safety، وتذكر سجلات الدفع كبيانات تُحفظ، لا كعرض للبيع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readerPathBlocked } from '../../src/worker/play-reader.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const READER_ORIGIN = 'https://play.horrass96.com';
const PRODUCTION_HOSTS = ['horrass96.com', 'www.horrass96.com'];

// بيانات تُحفظ (سياسة الخصوصية) وليست عرضًا للبيع.
const LEGAL_DATA_PAGES = new Set(['privacy.html']);

// كلمات تدل على عرض اشتراك أو سعر أو دفع. «دفع» وحدها مستثناة لأنها ترد في «دفعة أولى».
const MONEY = [
  /اشتراك/i, /سعر/i, /أسعار/i, /دولار/i, /جنيه/i, /ريال/i,
  /إنستا\s*باي/i, /انستاباي/i, /فودافون\s*كاش/i, /تبرع/i, /دعم\s+المجلس/i,
  /شراء/i, /اشتري/i, /بطاقة\s+الدفع/i,
  /subscription/i, /price/i, /donate/i, /checkout/i, /billing/i
];

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

function attr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"', 'i'));
  return m ? m[1] : null;
}

function hasAttr(tag, name) {
  return new RegExp('\\s' + name + '(?=[\\s=>/])', 'i').test(tag);
}

function hrefIsAppHidden(href) {
  try {
    const u = new URL(href, READER_ORIGIN + '/v3/');
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return readerPathBlocked(u.pathname) || PRODUCTION_HOSTS.includes(u.hostname);
  } catch { return false; }
}

/** يحاكي play-reader: يعيد النص الذي يراه المستخدم داخل التطبيق. */
export function appVisibleText(html) {
  const tokens = html.match(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>|[^<]+/gi) || [];
  const stack = [];
  const visible = [];
  let hidden = 0;
  for (const token of tokens) {
    if (token.startsWith('<!--') || /^<(script|style)/i.test(token)) continue;
    if (token.startsWith('</')) {
      const name = token.slice(2).replace(/[\s>].*$/, '').toLowerCase();
      while (stack.length) {
        const frame = stack.pop();
        if (frame.hidden) hidden--;
        if (frame.tag === name) break;
      }
      continue;
    }
    if (token.startsWith('<')) {
      const tag = token.replace(/\/>$/, '>');
      const name = tag.slice(1).replace(/[\s>/].*$/, '').toLowerCase();
      if (VOID.has(name) || /\/>$/.test(token)) continue;
      const id = attr(tag, 'id');
      const classes = (attr(tag, 'class') || '').split(/\s+/);
      const href = attr(tag, 'href');
      const hides =
        hasAttr(tag, 'data-haress-web-only') ||
        id === 'members' || id === 'supportDialog' ||
        classes.includes('member-cta') || classes.includes('support-dialog') || classes.includes('mobile-support') ||
        attr(tag, 'data-v3-target') === 'members' || attr(tag, 'data-v3-target') === 'sponsors' ||
        (name === 'a' && href !== null && hrefIsAppHidden(href));
      if (hides) { stack.push({ tag: name, hidden: true }); hidden++; }
      else stack.push({ tag: name, hidden: false });
      continue;
    }
    if (hidden === 0) visible.push(token.replace(/\s+/g, ' ').trim());
  }
  return visible.filter(Boolean).join(' ');
}

const pages = fs.readdirSync(here).filter((name) => name.endsWith('.html'));

test('the guard covers every static v3 page', () => {
  assert.ok(pages.includes('index.html'));
  assert.ok(pages.includes('privacy.html'));
});

for (const page of pages) {
  const served = !readerPathBlocked('/v3/' + page);
  test(`no subscription, price or payment is visible in the app on ${page}`, { skip: !served ? 'the reader host answers 404 for this page' : false }, () => {
    const text = appVisibleText(fs.readFileSync(path.join(here, page), 'utf8'));
    if (LEGAL_DATA_PAGES.has(page)) return;
    const hits = MONEY.filter((re) => re.test(text)).map(String);
    assert.deepEqual(hits, [], `${page} still shows money text inside the app: ${hits.join(', ')}`);
  });
}

test('the guard itself removes web-only blocks and blocked links', () => {
  const html = '<p>سعر الاشتراك</p><p data-haress-web-only>سعر الاشتراك</p>' +
    '<a href="/v3/subscription.html">الاشتراك والسعر</a><a href="/v3/about">عن المنصة</a>';
  const text = appVisibleText(html);
  assert.equal(text, 'سعر الاشتراك عن المنصة');
});

test('the privacy policy names payment only as stored data, never as an offer', () => {
  const text = appVisibleText(fs.readFileSync(path.join(here, 'privacy.html'), 'utf8'));
  assert.doesNotMatch(text, /اطلب|اشترك الآن|اشترك في|سعر|price|checkout/i);
});
