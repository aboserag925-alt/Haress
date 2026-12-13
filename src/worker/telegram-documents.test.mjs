import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './index.js';
import { parseDocumentPosts, safeImageUrl, documentTitle, fetchTelegramDocuments, decodeText, DOCUMENT_CHANNELS } from './telegram-documents.js';

const IMG = 'https://cdn4.telesco.pe/file/AbCdEf123.jpg';
const post = (id, inner) => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan/${id}">${inner}</div></div>`;
const photo = (url) => `<a class="tgme_widget_message_photo_wrap" style="background-image:url('${url}')"></a>`;

describe('documents: reading a public channel preview', () => {
  it('turns a photo post into a document with its source link', () => {
    const html = post(7, photo(IMG) + '<div class="tgme_widget_message_text">صفحة من مخطوطة<br>الكافي</div>');
    const items = parseDocumentPosts(html, 'chan', 'قناة الوثائق');
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'chan-7');
    assert.equal(items[0].channel, 'chan');
    assert.equal(items[0].channelLabel, 'قناة الوثائق');
    assert.equal(items[0].postId, 7);
    assert.equal(items[0].image, IMG);
    assert.equal(items[0].postUrl, 'https://t.me/chan/7');
    assert.equal(items[0].title, 'صفحة من مخطوطة الكافي');
    assert.equal(items[0].count, 1);
    assert.equal(items[0].description, 'صفحة من مخطوطة الكافي');
  });

  it('keeps an album as one document that carries all its images', () => {
    const html = post(9, photo(IMG) + photo('https://cdn4.telesco.pe/file/Second.jpg') + '<div class="tgme_widget_message_text">وثيقة بجزأين</div>');
    const items = parseDocumentPosts(html, 'chan', 'قناة');
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'chan-9');
    assert.equal(items[0].count, 2);
    assert.equal(items[0].images.length, 2);
    assert.equal(items[0].image, items[0].images[0]);
    assert.notEqual(items[0].images[0], items[0].images[1]);
    assert.equal(items[0].title, 'وثيقة بجزأين');
    assert.equal(items[0].number, 'وثيقة ٩');
  });

  it('skips emoji art, non-image links and posts without a photo', () => {
    const html = [
      post(1, '<div class="tgme_widget_message_text">بلا صورة</div>'),
      post(2, photo('//telegram.org/img/emoji/40/F09F918D.png') + '<div class="tgme_widget_message_text">إيموجي</div>'),
      post(3, photo('https://evil.example/doc.jpg') + '<div class="tgme_widget_message_text">نطاق آخر</div>'),
      post(4, photo('https://cdn4.telesco.pe/file/ok.png'))
    ].join('');
    const items = parseDocumentPosts(html, 'chan', 'قناة');
    assert.deepEqual(items.map((i) => i.postId), [4]);
  });

  it('takes the document name from the caption, and leaves an uncaptioned post unnamed', () => {
    assert.equal(documentTitle(''), '');
    assert.equal(documentTitle('🔴 الرزية: قلم وقرطاس\nنص طويل'), 'الرزية: قلم وقرطاس');
    const items = parseDocumentPosts(post(1234, photo(IMG)), 'chan', 'قناة');
    assert.equal(items[0].title, 'وثيقة مصورة');
    assert.equal(items[0].number, 'وثيقة ١٢٣٤');
  });

  it('only accepts https image links on Telegram CDN hosts', () => {
    assert.equal(safeImageUrl(IMG), IMG);
    assert.equal(safeImageUrl('//cdn4.telesco.pe/file/x.jpg'), 'https://cdn4.telesco.pe/file/x.jpg');
    assert.equal(safeImageUrl('http://cdn4.telesco.pe/file/x.jpg'), '');
    assert.equal(safeImageUrl('https://cdn4.telesco.pe/file/x.html'), '');
    assert.equal(safeImageUrl('https://cdn4.telesco.pe.evil.example/x.jpg'), '');
    assert.equal(safeImageUrl('https://evil.example/x.jpg'), '');
    assert.equal(safeImageUrl('javascript:alert(1)'), '');
    assert.equal(safeImageUrl(''), '');
  });
});

describe('documents: text from the channel is plain text', () => {
  it('decodes entities once, so a double-escaped tag never becomes markup', () => {
    const escaped = '&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;';
    const text = decodeText(escaped);
    assert.equal(text, '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.ok(!text.includes('<script'), 'no tag survives');
  });

  it('strips a real tag and keeps the words around it', () => {
    assert.equal(decodeText('<script>alert(1)</script>نص'), 'alert(1)نص');
    assert.equal(decodeText('<b>عنوان</b> المخطوط'), 'عنوان المخطوط');
  });

  it('never unescapes twice: &amp;amp; stays &amp;', () => {
    assert.equal(decodeText('&amp;amp;'), '&amp;');
    assert.equal(decodeText('a &amp; b'), 'a & b');
  });

  it('a post whose caption tries to inject markup keeps it as a title string', () => {
    const html = post(3, photo(IMG) + '<div class="tgme_widget_message_text">&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;</div>');
    const [item] = parseDocumentPosts(html, 'chan', 'قناة');
    assert.equal(item.title, '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.ok(!item.title.includes('<script'));
  });
});

describe('documents: the route', () => {
  it('returns the channels and their items, and rejects POST', async () => {
    const f = async (u) => new Response(post(11, photo(`https://cdn4.telesco.pe/file/${String(u).includes('ahl_hk') ? 'b' : 'a'}.jpg`) + '<div class="tgme_widget_message_text">وثيقة</div>'), { status: 200 });
    const res = await handleRequest(new Request('https://x.test/api/telegram-documents'), {}, f);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.items.length, DOCUMENT_CHANNELS.length);
    assert.deepEqual(body.channels.map((c) => c.handle), DOCUMENT_CHANNELS.map((c) => c.handle));
    const rejected = await handleRequest(new Request('https://x.test/api/telegram-documents', { method: 'POST' }), {}, f);
    assert.equal(rejected.status, 405);
  });

  it('stays empty and ok=false when Telegram cannot be read', async () => {
    const bad = async () => { throw new Error('offline'); };
    const res = await handleRequest(new Request('https://x.test/api/telegram-documents'), {}, bad);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.deepEqual(body.items, []);
  });

  it('reads every configured channel once per page', async () => {
    const urls = [];
    const f = async (u) => {
      urls.push(String(u));
      return new Response(post(5, photo(IMG) + '<div class="tgme_widget_message_text">وثيقة</div>'), { status: 200 });
    };
    await fetchTelegramDocuments(f, 1);
    assert.deepEqual(urls, DOCUMENT_CHANNELS.map((c) => `https://t.me/s/${c.handle}`));
  });

  it('keeps one row per post and returns the cursor for the next round', async () => {
    const f = async () => new Response(post(5, photo(IMG)) + post(9, photo(IMG)), { status: 200 });
    const out = await fetchTelegramDocuments(f, 1);
    assert.equal(out.items.length, DOCUMENT_CHANNELS.length * 2, 'the same post id in two channels is two documents');
    assert.equal(out.more, true);
    assert.deepEqual(Object.values(out.next), [5, 5]);
  });
});

describe('documents: the image proxy', () => {
  it('refuses a link that is not a Telegram CDN image', async () => {
    const res = await handleRequest(new Request('https://x.test/api/telegram-documents/image?u=' + encodeURIComponent('https://evil.example/a.jpg')), {}, async () => new Response('x'));
    assert.equal(res.status, 400);
  });

  it('streams the image with an attachment name when asked to download', async () => {
    let called = '';
    const f = async (u) => { called = String(u); return new Response('bytes', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }); };
    const res = await handleRequest(new Request('https://x.test/api/telegram-documents/image?download=1&u=' + encodeURIComponent(IMG)), {}, f);
    assert.equal(res.status, 200);
    assert.equal(called, IMG);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="AbCdEf123.jpg"$/);
  });

  it('refuses a redirect instead of following it off Telegram', async () => {
    let options = null;
    const f = async (u, opts) => { options = opts; return new Response(null, { status: 302, headers: { Location: 'https://evil.example/x.jpg' } }); };
    const res = await handleRequest(new Request('https://x.test/api/telegram-documents/image?u=' + encodeURIComponent(IMG)), {}, f);
    assert.equal(res.status, 502);
    assert.equal(options.redirect, 'manual');
  });

  it('refuses a response that is not an image', async () => {
    const f = async () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    const res = await handleRequest(new Request('https://x.test/api/telegram-documents/image?u=' + encodeURIComponent(IMG)), {}, f);
    assert.equal(res.status, 502);
  });
});

it('keeps archive documents available on the Play reader without opening checkout', async () => {
  const host = 'play.horrass96.com';
  const env = { PLAY_READER_HOST: host };
  const network = async (value) => {
    const src = new URL(value);
    assert.equal(src.origin, 'https://t.me');
    const handle = src.pathname.split('/').at(-1);
    return new Response(post(11, photo(IMG)).replace('data-post="chan/', `data-post="${handle}/`));
  };
  let response = await handleRequest(new Request(`https://${host}/api/telegram-documents?pages=1`), env, network);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.ok(body.items.length > 0);
  response = await handleRequest(new Request(`https://${host}/api/checkout`), env, async () => {
    throw Error('checkout must not reach a backend');
  });
  assert.equal(response.status, 404);
});
