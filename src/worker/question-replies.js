'use strict';

/**
 * رد الفريق على سؤال زائر من تيليجرام نفسه.
 *
 * السؤال يصل لمجموعة الفريق في رسالة من البوت (public-api.js). لو رد مشرف على الرسالة دي
 * بخاصية «الرد» في تيليجرام، العامل بيحفظ السؤال والجواب **مسودة** في جدول
 * answered_questions، فتظهر في اللوحة ← «الأسئلة والأجوبة» جاهزة للنشر بضغطة.
 *
 * - النشر يفضل قرار اللوحة: البوت ما بينشرش حاجة للزوار.
 * - وسيلة تواصل السائل ما بتتحفظش: سطرها آخر سطر في رسالة البوت دايمًا، وبيتشال قبل الحفظ.
 * - الحفظ لمشرفي المجموعة بس (زي /media-remove)، وفي محادثة خاصة لصاحب المحادثة المضبوطة بس.
 * - التحديث بيوصل من نفس الـwebhook بتاع بوت المكتبة (media-bot.js).
 */

import { ANSWERED_CATEGORIES, supabaseConfig } from './answered-questions.js';

export const QUESTION_HEADER = 'سؤال جديد من الموقع:';
export const CATEGORY_PREFIX = 'التصنيف: ';
export const CONTACT_PREFIX = 'وسيلة التواصل (اختيارية): ';
const MIN_QUESTION_LENGTH = 5;
const MAX_QUESTION_LENGTH = 1600;
const MAX_ANSWER_LENGTH = 8000;

function cleanValue(value) {
  return String(value == null ? '' : value).replace(/[﻿​\s]/g, '');
}

export function questionsChatIdFrom(env) {
  return cleanValue(env && (env.TELEGRAM_QUESTIONS_CHAT_ID || env.TELEGRAM_CHAT_ID));
}

/* رقم البوت هو الجزء قبل «:» في التوكن، فنعرف إن الرسالة المردود عليها رسالته هو. */
function botIdFrom(env) {
  const match = cleanValue(env && env.TELEGRAM_BOT_TOKEN).match(/^(\d+):/);
  return match ? match[1] : '';
}

/**
 * يرجع { question, category } من نص رسالة البوت، أو null لو الرسالة مش سؤال من الموقع.
 * الترتيب من public-api.js: العنوان، السؤال، ثم «التصنيف» ثم «وسيلة التواصل» لو موجودين.
 * بنقرا من الآخر، فسطر التواصل بيتشال دايمًا قبل أي حاجة تانية.
 */
export function parseQuestionMessage(text) {
  if (typeof text !== 'string' || !text.startsWith(QUESTION_HEADER + '\n')) return null;
  const lines = text.slice(QUESTION_HEADER.length).split('\n');
  if (lines.length && lines[lines.length - 1].startsWith(CONTACT_PREFIX)) lines.pop();
  let category = '';
  if (lines.length && lines[lines.length - 1].startsWith(CATEGORY_PREFIX)) {
    const label = lines.pop().slice(CATEGORY_PREFIX.length).trim();
    const found = ANSWERED_CATEGORIES.find(function (entry) { return entry.label === label; });
    if (found) category = found.slug;
  }
  const question = lines.join('\n').trim();
  if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) return null;
  return { question, category };
}

/* الجواب نص الرد. وسم زي #عقيدة جواه بيحدد التصنيف (أو يغيّره) وبيتشال من النص. */
export function parseAnswer(text) {
  let answer = typeof text === 'string' ? text : '';
  let category = '';
  for (const entry of ANSWERED_CATEGORIES) {
    const tag = '#' + entry.label;
    if (answer.includes(tag)) {
      if (!category) category = entry.slug;
      answer = answer.split(tag).join(' ');
    }
  }
  answer = answer.replace(/[ \t]{2,}/g, ' ').trim();
  return { answer, category };
}

/* رد نصي في محادثة الأسئلة على رسالة سؤال من البوت نفسه. */
export function isQuestionReply(message, env) {
  if (!message || typeof message.text !== 'string') return false;
  const chatId = questionsChatIdFrom(env);
  const botId = botIdFrom(env);
  if (!chatId || !botId || !message.chat || String(message.chat.id) !== chatId) return false;
  if (message.from && message.from.is_bot) return false;
  const original = message.reply_to_message;
  if (!original || !original.from || String(original.from.id) !== botId) return false;
  return typeof original.text === 'string' && original.text.startsWith(QUESTION_HEADER + '\n');
}

/**
 * يحفظ الرد مسودة ويرد في نفس المحادثة بالنتيجة.
 * telegram(method, payload) هو نداء البوت من media-bot.js، وextra فيه message_thread_id لو فيه موضوع.
 */
export async function handleQuestionReply(message, env, telegram, fetchImpl, extra) {
  const respond = (text) => telegram('sendMessage', {
    chat_id: message.chat.id,
    text,
    reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
    ...(extra || {})
  });

  if (message.chat.type !== 'private') {
    const userId = message.from && message.from.id;
    const member = userId ? await telegram('getChatMember', { chat_id: message.chat.id, user_id: userId }) : null;
    if (!member || !['creator', 'administrator'].includes(member.status)) {
      await respond('حفظ الأجوبة من هنا متاح لمشرفي المجموعة فقط.');
      return { saved: false, reason: 'not-admin' };
    }
  }

  const parsedQuestion = parseQuestionMessage(message.reply_to_message.text);
  const parsedAnswer = parseAnswer(message.text);
  if (!parsedQuestion) {
    await respond('لم يُحفظ الجواب: تعذرت قراءة نص السؤال من الرسالة.');
    return { saved: false, reason: 'question' };
  }
  if (!parsedAnswer.answer || parsedAnswer.answer.length > MAX_ANSWER_LENGTH) {
    await respond('لم يُحفظ الجواب: النص فارغ أو أطول من ٨٠٠٠ حرف.');
    return { saved: false, reason: 'answer' };
  }
  const category = parsedAnswer.category || parsedQuestion.category;
  if (!category) {
    await respond('لم يُحفظ الجواب: السؤال بلا تصنيف. أعد الرد ومعه وسم واحد: #عبادات أو #معاملات أو #عقيدة أو #أسرة.');
    return { saved: false, reason: 'category' };
  }

  const config = supabaseConfig(env);
  let ok = false;
  if (config) {
    try {
      const response = await fetchImpl(config.origin + '/rest/v1/answered_questions', {
        method: 'POST',
        headers: {
          apikey: config.serviceKey,
          Authorization: 'Bearer ' + config.serviceKey,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({ question: parsedQuestion.question, answer: parsedAnswer.answer, category, status: 'draft' }),
        signal: AbortSignal.timeout(10000)
      });
      ok = response.ok;
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    await respond('تعذر حفظ الجواب الآن. أعد المحاولة بعد قليل، أو أضفه من اللوحة.');
    return { saved: false, reason: 'storage' };
  }
  await respond('حُفظ الجواب مسودة في اللوحة ← «الأسئلة والأجوبة»، ولن يظهر للزوار قبل الضغط على «نشر» هناك. ' +
    'وسيلة تواصل السائل لم تُحفظ في الموقع، فإن كان كتبها فأرسل له الجواب عليها.');
  return { saved: true, category };
}
