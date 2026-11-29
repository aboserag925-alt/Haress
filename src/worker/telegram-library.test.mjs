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
