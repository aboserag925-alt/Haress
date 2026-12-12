'use strict';

/**
 * الوثائق المصورة: صور المخطوطات والوثائق من قنوات تليجرام العامة.
 *
 * لا نُخزّن نسخة من الصور ولا نرفعها إلى المستودع: نقرأ معاينة القناة العامة
 * (t.me/s/<channel>) ونعيد رابط الصورة نفسه من شبكة تليجرام مع رابط المنشور
 * الأصلي واسم القناة، فالقسم يعرضها من مصدرها ويذكر مصدرها.
 *
 * تُقرأ صفحة المعاينة كما يقرأها الزائر: كل منشور في مقطع
 * tgme_widget_message_wrap، وفيه data-post="<channel>/<id>" ونص التعليق
 * وروابط الصور في background-image.
 */

const MAX_ITEMS_PER_CHANNEL = 160;
const MAX_CAPTION = 400;

/* القنوات التي حدّدها صاحب الموقع (٨ ديسمبر ٢٠٢٦) كمصدر للوثائق المصورة. */
export const DOCUMENT_CHANNELS = [
  { handle: 'almohajrina_walansar_documents', label: 'وثائق أهل البيت بين الاتباع والابتداع' },
  { handle: 'ahl_hk_documents', label: 'وثائق محبي أهل البيت' }
];

/* صور تليجرام تُخدم من هذه النطاقات فقط؛ أي رابط آخر يُرفض ولا يُمرَّر. */
const IMAGE_HOST = /^(?:[a-z0-9-]+\.)*(?:telesco\.pe|cdn-telegram\.org)$/i;

/* إزالة وسوم HTML بمرور واحد: أي ما بين < و> يُطرح، والباقي يبقى نصًّا.
   لا استبدال متكرر ولا تعبير نمطي يسمح بوسم مزدوج. */
function stripTags(value) {
  const text = String(value || '');
  let out = '';
  let depth = 0;
  for (const character of text) {
    if (character === '<') { depth += 1; continue; }
    if (character === '>') { if (depth > 0) depth -= 1; continue; }
    if (depth === 0) out += character;
  }
  return out;
}

/* كيانات HTML المعروفة. تُفكّ مرة واحدة فقط: &amp;lt; يبقى &lt; ولا يصير <. */
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  '#33': '!', '#39': "'", '#x27': "'", '#x2f': '/', '#x2F': '/'
};

function decodeEntitiesOnce(value) {
  return String(value || '').replace(/&(#[xX]?[0-9A-Fa-f]+|[a-zA-Z]+);/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : match
  ));
}

export function decodeText(value, limit = MAX_CAPTION) {
  const text = stripTags(String(value || '').replace(/<br\s*\/?>/gi, ' '));
  return decodeEntitiesOnce(text).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function arabicDigits(value) {
  return String(value).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}

/* رابط صورة صالح: https على نطاق تليجرام، وينتهي بامتداد صورة. */
export function safeImageUrl(raw) {
  let url = String(raw || '').trim();
  if (!url) return '';
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https:\/\//i.test(url)) return '';
  try {
    const parsed = new URL(url);
    if (!IMAGE_HOST.test(parsed.hostname)) return '';
    if (!/\.(?:jpe?g|png|webp|avif)$/i.test(parsed.pathname)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/* اسم الوثيقة من تعليق المنشور: أول سطر واضح بلا رموز ولا إيموجي ولا علامات طرفية.
   منشور بلا تعليق لا يُخترع له اسم: يبقى «وثيقة مصورة» ورقمه في سطر منفصل. */
export function documentTitle(caption) {
  const text = String(caption || '').trim();
  if (!text) return '';
  const parts = text.split('\n')
    .flatMap((line) => line.split(/[.!؟]\s|\s{2,}/))
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  for (const part of parts) {
    const cleaned = part
      .replace(/^[\s\-–—:•*"'«»()\[\]{}#]+/, '')
      .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '')
      .replace(/[\s\-–—:،.]+$/, '')
      .trim();
    if (cleaned.length >= 4) return cleaned.slice(0, 90);
  }
  return '';
}

/**
 * يقرأ صفحة معاينة قناة واحدة ويعيد صورها.
 * كل صورة في ألبوم منشور واحد عنصر مستقل، وعنوانه يذكر ترتيبها.
 */
export function parseDocumentPosts(html, channel, label) {
  const items = [];
  const posts = String(html || '').split('tgme_widget_message_wrap').slice(1);
  for (const post of posts) {
    const id = (post.match(/data-post="[A-Za-z0-9_]+\/(\d+)"/) || [])[1];
    if (!id) continue;
    const caption = decodeText((post.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1]);
    const photos = [];
    const seen = new Set();
    for (const match of post.matchAll(/background-image:url\('([^']+)'\)/g)) {
      const url = safeImageUrl(match[1]);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      photos.push(url);
    }
    if (!photos.length) continue;
    /* منشور = وثيقة واحدة، وكل صوره تُفتح وراء بعض في العارض. */
    const name = documentTitle(caption);
    items.push({
      id: `${channel}-${id}`,
      channel,
      channelLabel: label,
      postId: Number(id),
      title: name || 'وثيقة مصورة',
      number: 'وثيقة ' + arabicDigits(id),
      description: caption,
      images: photos,
      image: photos[0],
      count: photos.length,
      postUrl: `https://t.me/${channel}/${id}`
    });
  }
  return items;
}

/**
 * يقرأ آخر صفحات عدة قنوات (الأحدث أولًا) ويعيد عناصرها بلا تكرار.
 * pages=N لكل قناة، والصفحة نحو ٢٠ منشورًا.
 */
export async function fetchTelegramDocuments(fetchImpl, pages, channels = DOCUMENT_CHANNELS, cursors = {}) {
  const limit = Math.min(10, Math.max(1, Number(pages) || 1));
  const items = [];
  const next = {};
  let ok = false;
  for (const channel of channels) {
    let channelItems = [];
    let lowestSeen = 0;
    try {
      let before = Number(cursors[channel.handle]) || 0;
      for (let n = 0; n < limit; n++) {
        const src = `https://t.me/s/${channel.handle}` + (before ? `?before=${before}` : '');
        const res = await fetchImpl(src, { headers: { 'Accept-Language': 'ar,en' }, signal: AbortSignal.timeout(6000) });
        if (!res.ok) break;
        const html = await res.text();
        ok = true;
        channelItems = channelItems.concat(parseDocumentPosts(html, channel.handle, channel.label));
        const ids = [...html.matchAll(/data-post="[A-Za-z0-9_]+\/(\d+)"/g)].map((m) => Number(m[1]));
        const lowest = ids.length ? Math.min(...ids) : 0;
        if (!lowest) break;
        lowestSeen = lowest;
        if (lowest <= 1 || (before && lowest >= before)) break;
        before = lowest;
      }
    } catch {
      /* قناة تعذّرت قراءتها لا تُسقط الباقي */
    }
    items.push(...channelItems.slice(0, MAX_ITEMS_PER_CHANNEL));
    next[channel.handle] = lowestSeen > 1 ? lowestSeen : 0;
  }
  const seen = new Set();
  const unique = items.filter((item) => !seen.has(item.id) && seen.add(item.id));
  return { ok, items: unique, next, more: Object.values(next).some((id) => id > 1) };
}

/**
 * تمرير صورة تليجرام عبر العامل: تُستخدم للتحميل (attachment) وعند تعذّر
 * تحميل الصورة من مصدرها في الصفحة. النطاق المسموح واحد، والرابط يُعاد بناؤه
 * من جديد فلا يُمرَّر أي عنوان يختاره الطالب.
 */
export async function documentImageResponse(request, fetchImpl) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.pathname !== '/api/telegram-documents/image') return null;
  const headers = { 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  const image = safeImageUrl(url.searchParams.get('u'));
  if (!image) return new Response(JSON.stringify({ error: 'bad-image' }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  const download = url.searchParams.get('download') === '1';
  let upstream;
  try {
    /* redirect: manual — تحويل من تليجرام إلى نطاق آخر لا يُتبع أصلًا. */
    upstream = await fetchImpl(image, { headers: { Accept: 'image/*' }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
  } catch {
    return new Response(JSON.stringify({ error: 'fetch' }), { status: 502, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  if (!upstream || upstream.status >= 300) {
    return new Response(JSON.stringify({ error: 'fetch' }), { status: 502, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  const type = String(upstream.headers.get('content-type') || '');
  if (!/^image\//i.test(type)) {
    return new Response(JSON.stringify({ error: 'not-image' }), { status: 502, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  const name = (image.split('/').pop() || 'document.jpg').replace(/[^A-Za-z0-9._-]/g, '').slice(-80) || 'document.jpg';
  const outHeaders = {
    ...headers,
    'Content-Type': type,
    'Cache-Control': 'public, max-age=86400',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"`
  };
  return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers: outHeaders });
}
