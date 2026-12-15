// رد المشرف على سؤال زائر من تيليجرام: يتحفظ مسودة بلا وسيلة تواصل، ولمشرفي المجموعة بس.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleQuestionReply, isQuestionReply, parseAnswer, parseQuestionMessage } from './question-replies.js';
import { questionMessage } from './public-api.js';
import { processMediaUpdate } from './media-bot.js';

const GROUP = '-1002660217755';
const SUPABASE = 'https://uzepglfimareggswjzlf.supabase.co';
const env = {
  DEPLOYMENT_ENV: 'production',
  TELEGRAM_BOT_TOKEN: '111:bot',
  TELEGRAM_MEDIA_GROUP_ID: GROUP,
  TELEGRAM_CHAT_ID: GROUP,
  SUPABASE_URL: SUPABASE,
  SUPABASE_SERVICE_ROLE_KEY: 'service-key'
};

const QUESTION = 'ما حكم صيام يوم الجمعة منفردًا؟';
const botQuestion = (category, contact) => ({
  message_id: 50,
  from: { id: 111, is_bot: true },
  chat: { id: Number(GROUP), type: 'supergroup' },
  text: questionMessage(QUESTION, category, contact)
});
const reply = (text, original, extra) => ({
  message_id: 51,
  from: { id: 7, is_bot: false },
  chat: { id: Number(GROUP), type: 'supergroup' },
  text,
  reply_to_message: original,
  ...(extra || {})
});

function fakeTelegram(status) {
  const calls = [];
  async function telegram(method, payload) {
    calls.push({ method, payload });
    if (method === 'getChatMember') return { status };
    return { message_id: 99 };
  }
  return { telegram, calls };
}

function fakeSupabase(ok) {
  const inserts = [];
  async function fetchImpl(url, init) {
    inserts.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return new Response(null, { status: ok === false ? 500 : 201 });
  }
  return { fetchImpl, inserts };
}

test('قراءة رسالة السؤال: النص والتصنيف، ووسيلة التواصل ما بتطلعش', () => {
  const parsed = parseQuestionMessage(questionMessage(QUESTION, 'worship', 'واتساب 0100'));
  assert.deepEqual(parsed, { question: QUESTION, category: 'worship' });
  assert.deepEqual(parseQuestionMessage(questionMessage(QUESTION, '', '')), { question: QUESTION, category: '' });
  assert.deepEqual(parseQuestionMessage(questionMessage(QUESTION, '', 'telegram @x')), { question: QUESTION, category: '' });
  assert.equal(parseQuestionMessage('رسالة تانية'), null);
  assert.equal(parseQuestionMessage(questionMessage('سؤ', '', '')), null);
});

test('وسم التصنيف في الجواب بيتشال من النص وبيحدد التصنيف', () => {
  assert.deepEqual(parseAnswer('الجواب هنا #عقيدة'), { answer: 'الجواب هنا', category: 'creed' });
  assert.deepEqual(parseAnswer('  جواب بلا وسم '), { answer: 'جواب بلا وسم', category: '' });
  assert.deepEqual(parseAnswer('#أسرة'), { answer: '', category: 'family' });
});

test('الرد لازم يكون نص على رسالة سؤال من البوت نفسه في محادثة الأسئلة', () => {
  const original = botQuestion('worship', '');
  assert.equal(isQuestionReply(reply('جواب', original), env), true);
  assert.equal(isQuestionReply(reply('جواب', { ...original, from: { id: 222, is_bot: true } }), env), false, 'بوت تاني');
  assert.equal(isQuestionReply(reply('جواب', { ...original, text: 'صورة جديدة' }), env), false, 'مش رسالة سؤال');
  assert.equal(isQuestionReply(reply('جواب', original, { chat: { id: -100999, type: 'supergroup' } }), env), false, 'محادثة تانية');
  assert.equal(isQuestionReply(reply('جواب', undefined), env), false, 'مش رد');
  assert.equal(isQuestionReply({ ...reply('جواب', original), text: undefined }, env), false, 'مش نص');
  assert.equal(isQuestionReply(reply('جواب', original, { from: { id: 9, is_bot: true } }), env), false, 'مرسل بوت');
});

test('رد المشرف بيتحفظ مسودة بلا وسيلة التواصل، والبوت بيأكد في نفس الموضوع', async () => {
  const tg = fakeTelegram('administrator');
  const db = fakeSupabase(true);
  const message = reply('يُكره إفراده بالصيام إلا أن يوافق عادة.', botQuestion('worship', 'واتساب 0100'));
  const result = await handleQuestionReply(message, env, tg.telegram, db.fetchImpl, { message_thread_id: 4 });
  assert.deepEqual(result, { saved: true, category: 'worship' });
  assert.equal(db.inserts.length, 1);
  assert.equal(db.inserts[0].url, SUPABASE + '/rest/v1/answered_questions');
  assert.deepEqual(db.inserts[0].body, {
    question: QUESTION,
    answer: 'يُكره إفراده بالصيام إلا أن يوافق عادة.',
    category: 'worship',
    status: 'draft'
  });
  assert.equal(JSON.stringify(db.inserts[0].body).includes('0100'), false, 'وسيلة التواصل ما اتحفظتش');
  const sent = tg.calls.find((call) => call.method === 'sendMessage');
  assert.match(sent.payload.text, /مسودة/);
  assert.equal(sent.payload.message_thread_id, 4);
  assert.equal(sent.payload.reply_parameters.message_id, 51);
});

test('غير المشرف ما بيحفظش حاجة', async () => {
  const tg = fakeTelegram('member');
  const db = fakeSupabase(true);
  const result = await handleQuestionReply(reply('جواب', botQuestion('worship', '')), env, tg.telegram, db.fetchImpl);
  assert.equal(result.saved, false);
  assert.equal(db.inserts.length, 0);
  assert.match(tg.calls.at(-1).payload.text, /لمشرفي المجموعة فقط/);
});

test('في محادثة خاصة مع البوت ما فيش فحص إشراف', async () => {
  const tg = fakeTelegram('member');
  const db = fakeSupabase(true);
  const original = { ...botQuestion('family', ''), chat: { id: 555, type: 'private' } };
  const message = reply('جواب', original, { chat: { id: 555, type: 'private' } });
  const result = await handleQuestionReply(message, { ...env, TELEGRAM_QUESTIONS_CHAT_ID: '555' }, tg.telegram, db.fetchImpl);
  assert.equal(result.saved, true);
  assert.equal(tg.calls.some((call) => call.method === 'getChatMember'), false);
});

test('سؤال بلا تصنيف محتاج وسم في الرد، والوسم بيغيّر التصنيف الموجود', async () => {
  const db = fakeSupabase(true);
  const missing = await handleQuestionReply(reply('جواب', botQuestion('', '')), env, fakeTelegram('creator').telegram, db.fetchImpl);
  assert.equal(missing.reason, 'category');
  assert.equal(db.inserts.length, 0);
  const tagged = await handleQuestionReply(reply('جواب #معاملات', botQuestion('worship', '')), env, fakeTelegram('creator').telegram, db.fetchImpl);
  assert.equal(tagged.category, 'transactions');
  assert.equal(db.inserts[0].body.answer, 'جواب');
});

test('فشل الحفظ بيتقال للمشرف وما بيدّعيش النجاح', async () => {
  const tg = fakeTelegram('administrator');
  const result = await handleQuestionReply(reply('جواب', botQuestion('creed', '')), env, tg.telegram, fakeSupabase(false).fetchImpl);
  assert.equal(result.reason, 'storage');
  assert.match(tg.calls.at(-1).payload.text, /تعذر حفظ الجواب/);
});

test('من الـwebhook: الرد بيروح للمسودات مش لمكتبة الوسائط', async () => {
  const requests = [];
  async function fetchImpl(url, init) {
    const target = new URL(String(url));
    const method = (init && init.method) || 'GET';
    requests.push({ host: target.hostname, path: target.pathname, method, body: init && init.body });
    if (target.hostname === 'api.telegram.org') {
      const body = target.pathname.endsWith('/getChatMember') ? { status: 'administrator' } : { message_id: 99 };
      return new Response(JSON.stringify({ ok: true, result: body }), { status: 200 });
    }
    if (target.pathname.startsWith('/storage/v1/object/')) {
      if (method === 'POST') return new Response('{}', { status: 200 });
      return new Response('{"statusCode":"404","error":"not_found"}', { status: 400 });
    }
    if (target.pathname === '/rest/v1/answered_questions') return new Response(null, { status: 201 });
    return new Response('unexpected', { status: 500 });
  }
  const update = { update_id: 300, message: { ...reply('جواب #عبادات', botQuestion('', '')), date: 1764500000 } };
  await processMediaUpdate(update, env, fetchImpl);
  const inserts = requests.filter((entry) => entry.path === '/rest/v1/answered_questions');
  assert.equal(inserts.length, 1);
  assert.equal(JSON.parse(inserts[0].body).status, 'draft');
  const sends = requests.filter((entry) => entry.path.endsWith('/sendMessage'));
  assert.equal(sends.length, 1);
  assert.match(JSON.parse(sends[0].body).text, /مسودة/);
});
