import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, parseTelegramLibrary } from './index.js';

const page = (id, inner) => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan/${id}">${inner}</div></div>`;
const html = [
  page(1, '<a class="tgme_widget_message_document_wrap" href="https://t.me/chan/1"><div class="tgme_widget_message_document_title">كتاب التوحيد.pdf</div></a><div class="tgme_widget_message_text">طبعة محققة</div>'),
  page(2, '<div class="tgme_widget_message_text">رابط https://youtu.be/x</div>'),
  page(3, '<div class="tgme_widget_message_voice_player"></div><i class="tgme_widget_message_voice"></i><div class="tgme_widget_message_text">مجلس 49</div>'),
  page(4, '<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document_title">notes.zip</div></a>')
].join('');

describe('telegram library links', () => {
  it('keeps only PDF books and audio, newest first, as t.me links', () => {
    const items = parseTelegramLibrary(html, 'chan');
    assert.deepEqual(items.map((i) => [i.id, i.type, i.url]), [
      [3, 'audio', 'https://t.me/chan/3'],
      [1, 'book', 'https://t.me/chan/1']
    ]);
    assert.equal(items[1].title, 'كتاب التوحيد.pdf');
    assert.equal(items[1].note, 'طبعة محققة');
  });
  it('route returns empty list when Telegram fails and rejects POST', async () => {
    const bad = async () => { throw new Error('x'); };
    const res = await handleRequest(new Request('https://x.test/api/telegram-library'), {}, bad);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).items, []);
    const post = await handleRequest(new Request('https://x.test/api/telegram-library', { method: 'POST' }), {}, bad);
    assert.equal(post.status, 405);
  });
  it('parses the real channel preview shape without throwing', () => {
    assert.ok(Array.isArray(parseTelegramLibrary('<html>nothing</html>')));
  });
});

describe('telegram library paging', () => {
  it('follows before= across pages, dedupes, and filters audio', async () => {
    const p1 = page(30, '<i class="tgme_widget_message_voice"></i><div class="tgme_widget_message_text">مجلس 30</div>') + page(21, '<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document_title">a.pdf</div></a>');
    const p2 = page(20, '<i class="tgme_widget_message_voice"></i><div class="tgme_widget_message_text">مجلس 20</div>') + page(1, '<i class="tgme_widget_message_voice"></i><div class="tgme_widget_message_text">مجلس 1</div>');
    const urls = [];
    const f = async (u) => { urls.push(String(u)); return new Response(String(u).includes('before=21') ? p2 : p1, { status: 200 }); };
    const out = await (await handleRequest(new Request('https://x.test/api/telegram-library?pages=5&type=audio'), {}, f)).json();
    assert.deepEqual(out.items.map((i) => i.id).sort((a, b) => b - a), [30, 20, 1]);
    assert.ok(urls[1].endsWith('?before=21'));
    assert.equal(urls.length, 2);
  });
  it('caps pages at 10 and defaults to one page', async () => {
    let n = 0;
    const f = async () => { n++; return new Response(page(1000 - n, '<i class="tgme_widget_message_voice"></i>'), { status: 200 }); };
    await handleRequest(new Request('https://x.test/api/telegram-library'), {}, f);
    assert.equal(n, 1);
    n = 0;
    await handleRequest(new Request('https://x.test/api/telegram-library?pages=99'), {}, f);
    assert.equal(n, 10);
  });
});

describe('telegram library channel', () => {
  it('reads the recordings channel horaseosona and links to it', async () => {
    const urls = [];
    const f = async (u) => { urls.push(String(u)); return new Response(page(7, '<i class="tgme_widget_message_voice"></i><div class="tgme_widget_message_text">مجلس 7</div>'), { status: 200 }); };
    const out = await (await handleRequest(new Request('https://x.test/api/telegram-library?type=audio'), {}, f)).json();
    assert.equal(out.channel, 'horaseosona');
    assert.equal(urls[0], 'https://t.me/s/horaseosona');
    assert.equal(out.items[0].url, 'https://t.me/horaseosona/7');
  });
});

describe('telegram audio documents (real preview shape)', () => {
  const doc = (id, title, extra, icon, text) => page(id, `<a class="tgme_widget_message_document_wrap" href="https://t.me/chan/${id}"> <div class="tgme_widget_message_document_icon accent_bg${icon}"></div> <div class="tgme_widget_message_document"> <div class="tgme_widget_message_document_title accent_color" dir="auto">${title}</div> <div class="tgme_widget_message_document_extra" dir="auto">${extra}</div> </div> </a>${text ? `<div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div>` : ''}`);
  it('treats audio-icon documents and audio file names as audio, reads title and duration', () => {
    const items = parseTelegramLibrary([
      doc(10, 'Audio', '', ' audio', 'مجلس قراءة صحيح مسلم 53'),
      doc(11, 'مجلس 59.mp3', '53:10', '', ''),
      doc(12, 'مجلس 60', '1:52:12', ' audio', ''),
      doc(13, 'notes.pdf', '1.5 MB', '', 'ملف'),
      doc(14, 'archive.zip', '2 MB', '', '')
    ].join(''), 'chan');
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    assert.equal(by[10].type, 'audio'); assert.equal(by[10].title, 'مجلس قراءة صحيح مسلم — ٥٣'); assert.equal(by[10].duration, '');
    assert.equal(by[11].title, 'مجلس — ٥٩'); assert.equal(by[11].duration, '53:10');
    assert.equal(by[12].duration, '1:52:12');
    assert.equal(by[13].type, 'book');
    assert.equal(by[14], undefined);
  });
});

describe('telegram audio: performer line and untitled posts', () => {
  const d = (id, title, extra) => page(id, `<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document_icon accent_bg audio"></div><div class="tgme_widget_message_document"><div class="tgme_widget_message_document_title" dir="auto">${title}</div><div class="tgme_widget_message_document_extra" dir="auto">${extra}</div></div></a>`);
  it('keeps the performer, drops file sizes, and names untitled posts by number', () => {
    const by = Object.fromEntries(parseTelegramLibrary(d(5, 'مجلس 53', 'إستراحة اهل الأثر') + d(6, 'Audio', '') + d(7, 'مجلس 54.mp3', '45.2 MB'), 'chan').map((i) => [i.id, i]));
    assert.equal(by[5].by, 'د. خالد الحارس');
    assert.equal(by[6].title, 'تسجيل صوتي رقم 6');
    assert.equal(by[7].by, '');
  });
});


describe('telegram audio: one title form, one author name, no repeats', () => {
  const d = (id, title, extra) => page(id, `<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document_icon accent_bg audio"></div><div class="tgme_widget_message_document"><div class="tgme_widget_message_document_title" dir="auto">${title}</div><div class="tgme_widget_message_document_extra" dir="auto">${extra}</div></div></a>`);
  it('writes every session number in one form with Arabic-Indic digits', () => {
    const items = parseTelegramLibrary(
      d(20, 'مجلس قراءة صحيح مسلم 40', 'إستراحة اهل الأثر') +
      d(21, 'مجلس قراءة صحيح مسلم (9)', 'د خالد الحارس') +
      d(22, 'مجلس صحيح مسلم برقم 55', 'خالد نجم حارس السَُنَّى') +
      d(23, 'مجلس قراءة صحيح مسلم رقم ٦١', 'استراحة أهل الأثر') +
      d(24, 'مجلس قراءة صحيح مسلم', 'إستراحة اهل الأثر'), 'chan');
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    assert.equal(by[20].title, 'مجلس قراءة صحيح مسلم — ٤٠');
    assert.equal(by[21].title, 'مجلس قراءة صحيح مسلم — ٩');
    assert.equal(by[22].title, 'مجلس صحيح مسلم — ٥٥');
    assert.equal(by[23].title, 'مجلس قراءة صحيح مسلم — ٦١');
    assert.equal(by[24].title, 'مجلس قراءة صحيح مسلم');
    [20, 21, 22, 23, 24].forEach((id) => assert.equal(by[id].by, 'د. خالد الحارس'));
  });
  it('keeps one row per session when the channel posted it twice', async () => {
    const page1 = page(40, '<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document_icon accent_bg audio"></div><div class="tgme_widget_message_document"><div class="tgme_widget_message_document_title" dir="auto">مجلس قراءة صحيح مسلم 40</div></div></a>');
    const page2 = page(41, '<a class="tgme_widget_message_document_wrap"><div class="tgme_widget_message_document_icon accent_bg audio"></div><div class="tgme_widget_message_document"><div class="tgme_widget_message_document_title" dir="auto">مجلس قراءة صحيح مسلم (40)</div></div></a>');
    const html = page1 + page2;
    const res = await handleRequest(new Request('https://x.test/api/telegram-library?pages=1'), {}, async () => new Response(html, { status: 200 }));
    const body = await res.json();
    const rows = body.items.filter((i) => i.title === 'مجلس قراءة صحيح مسلم — ٤٠');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 41);
  });
});

describe('telegram library cache', () => {
  it('uses one cache entry per type and pages, ignoring extra query params', async () => {
    const store = new Map();
    const prev = globalThis.caches;
    globalThis.caches = { default: {
      match: async (req) => { const r = store.get(req.url); return r ? r.clone() : undefined; },
      put: async (req, res) => { store.set(req.url, res); }
    } };
    try {
      let n = 0;
      const f = async () => { n++; return new Response(page(50, '<i class="tgme_widget_message_voice"></i><div class="tgme_widget_message_text">مجلس 50</div>'), { status: 200 }); };
      const first = await handleRequest(new Request('https://x.test/api/telegram-library?type=audio&pages=1'), {}, f);
      assert.equal((await first.json()).items.length, 1);
      assert.equal(n, 1);
      await handleRequest(new Request('https://x.test/api/telegram-library?type=audio&pages=1&junk=a'), {}, f);
      await handleRequest(new Request('https://x.test/api/telegram-library?junk=b&pages=1&type=audio&x=1'), {}, f);
      assert.equal(n, 1, 'extra params must not bypass the cache');
      assert.deepEqual([...store.keys()], ['https://x.test/api/telegram-library?type=audio&pages=1']);
      await handleRequest(new Request('https://x.test/api/telegram-library?type=audio&pages=3'), {}, f);
      assert.ok(n > 1, 'a different pages value is a different entry');
    } finally {
      if (prev === undefined) delete globalThis.caches; else globalThis.caches = prev;
    }
  });
  it('does not cache an empty or failed answer', async () => {
    const store = new Map();
    const prev = globalThis.caches;
    globalThis.caches = { default: { match: async () => undefined, put: async (req, res) => { store.set(req.url, res); } } };
    try {
      await handleRequest(new Request('https://x.test/api/telegram-library?type=audio&pages=1'), {}, async () => { throw new Error('down'); });
      assert.equal(store.size, 0);
    } finally {
      if (prev === undefined) delete globalThis.caches; else globalThis.caches = prev;
    }
  });
});
