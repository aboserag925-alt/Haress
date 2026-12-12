import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleRequest } from './index.js';

/*
 * قائمة التسجيلات الصوتية تُقرأ من فهرس الموقع (/v3/archive-audio.json) وتُشغَّل داخل الموقع.
 * لا يبقى في العامل مسار يقرأ قناة تليجرام أو يرجّع روابطها للمقاطع، حتى لا يعود العرض القديم
 * من باب خلفي: طلب المسار القديم لا يُعيد قائمة، والملف لا يحمل رابط تليجرام ولا قراءة القناة.
 */
const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');

test('المسار القديم لقائمة تسجيلات تليجرام لم يبق له وجود', async () => {
  const fetchImpl = async () => { throw new Error('the worker must not read t.me'); };
  const res = await handleRequest(new Request('https://x.test/api/telegram-library?type=audio&pages=2'), {}, fetchImpl);
  assert.notEqual(res.status, 200);
});

test('العامل لا يحمل رابط تليجرام ولا قراءة لقناة التسجيلات', () => {
  assert.doesNotMatch(source, /t\.me\//);
  assert.doesNotMatch(source, /telegram-library/i);
  assert.doesNotMatch(source, /horaseosona/);
});
