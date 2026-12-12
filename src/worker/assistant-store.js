'use strict';

/**
 * مخزنان صغيران للمساعد، كل واحد Durable Object في تخزين SQLite:
 *
 * ASSISTANT_LIMITER — عدّاد أسئلة لكل عنوان IP. عدّاد في ذاكرة العزل لا يكفي: Cloudflare
 *   تشغّل عزلات كثيرة، فحد الاستخدام لازم يكون في مكان واحد يراه الجميع. وفيه كذلك حصة
 *   يومية لاستدعاءات النموذج، وهي الحماية الحقيقية من أي تكلفة: بعدها يشتغل البحث بلا صياغة.
 *
 * ASSISTANT_LOG — الأسئلة التي لم يجد لها المساعد إجابة (أو التي ردّ عليها «اسأل الشيخ»)،
 *   بلا تكرار: السؤال المتطابق يزيد عدّاده، فيعرف المشرف أي سؤال يتكرر وأي مادة ناقصة.
 *   لا يُحفظ عنوان IP مع السؤال.
 */

const WINDOW_MS = 15 * 60 * 1000;
const WINDOW_LIMIT = 10;
const AI_DAY_LIMIT = 150;
const MAX_ADDRESS = 64;
const MAX_QUESTION = 400;
const MAX_ROWS = 2000;
const MAX_REASON = 32;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export class AssistantLimiter {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS attempts (
      address TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS budget (
      day TEXT PRIMARY KEY,
      used INTEGER NOT NULL
    )`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'POST') return json(405, { error: 'method' });
    let body = null;
    try { body = await request.json(); } catch { return json(400, { error: 'body' }); }

    if (url.pathname === '/consume') {
      const address = String((body && body.address) || '').trim().slice(0, MAX_ADDRESS);
      if (!address) return json(400, { error: 'address' });
      const now = Number(body && body.now) || Date.now();
      // جملة واحدة: عزلان يسألان في نفس اللحظة لا يقرآن العدّاد القديم معًا.
      const row = this.sql.exec(
        `INSERT INTO attempts (address, count, reset_at) VALUES (?, 1, ?)
         ON CONFLICT(address) DO UPDATE SET
           count = CASE WHEN attempts.reset_at <= ? THEN 1 ELSE attempts.count + 1 END,
           reset_at = CASE WHEN attempts.reset_at <= ? THEN ? ELSE attempts.reset_at END
         RETURNING count, reset_at`,
        address, now + WINDOW_MS, now, now, now + WINDOW_MS
      ).one();
      const count = Number(row && row.count) || 1;
      const resetAt = Number(row && row.reset_at) || now + WINDOW_MS;
      this.sql.exec('DELETE FROM attempts WHERE reset_at <= ?', now);
      return json(200, {
        allowed: count <= WINDOW_LIMIT,
        remaining: Math.max(0, WINDOW_LIMIT - count),
        resetAt
      });
    }

    if (url.pathname === '/budget') {
      const day = String((body && body.day) || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json(400, { error: 'day' });
      // أول يوم لا يوجد فيه صف أصلًا: one() يرمي خطأ على صفر نتائج، فتُقرأ الصفوف كقائمة.
      const rows = this.sql.exec('SELECT used FROM budget WHERE day = ?', day).toArray();
      const used = rows.length ? Number(rows[0].used) || 0 : 0;
      if (used >= AI_DAY_LIMIT) return json(200, { allowed: false, used, limit: AI_DAY_LIMIT });
      this.sql.exec(
        `INSERT INTO budget (day, used) VALUES (?, 1)
         ON CONFLICT(day) DO UPDATE SET used = budget.used + 1`,
        day
      );
      this.sql.exec('DELETE FROM budget WHERE day < ?', day);
      return json(200, { allowed: true, used: used + 1, limit: AI_DAY_LIMIT });
    }

    return json(404, { error: 'not_found' });
  }
}

export class AssistantLog {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS unanswered (
      key TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      scope TEXT NOT NULL,
      reason TEXT NOT NULL,
      count INTEGER NOT NULL,
      first_ts INTEGER NOT NULL,
      last_ts INTEGER NOT NULL
    )`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/record' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
      const question = String((body && body.question) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION);
      if (!question) return json(400, { error: 'question' });
      const scope = body && body.scope === 'shia' ? 'shia' : 'site';
      const reason = String((body && body.reason) || 'nomatch').slice(0, MAX_REASON);
      const ts = Number(body && body.ts) || Date.now();
      const key = scope + '|' + question.toLowerCase();
      this.sql.exec(
        `INSERT INTO unanswered (key, question, scope, reason, count, first_ts, last_ts)
         VALUES (?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(key) DO UPDATE SET count = unanswered.count + 1, last_ts = ?`,
        key, question, scope, reason, ts, ts, ts
      );
      // سقف صريح: أقدم الصفوف تخرج، فلا ينمو المخزن بلا حد.
      this.sql.exec(
        `DELETE FROM unanswered WHERE key IN (
           SELECT key FROM unanswered ORDER BY last_ts DESC LIMIT -1 OFFSET ?
         )`,
        MAX_ROWS
      );
      return json(200, { ok: true });
    }

    if (url.pathname === '/list' && request.method === 'GET') {
      const asked = Number(url.searchParams.get('limit')) || 100;
      const limit = Math.min(Math.max(asked, 1), 300);
      const rows = this.sql.exec(
        `SELECT question, scope, reason, count, first_ts, last_ts
         FROM unanswered ORDER BY last_ts DESC LIMIT ?`,
        limit
      ).toArray();
      return json(200, {
        count: rows.length,
        items: rows.map((row) => ({
          question: String(row.question || ''),
          scope: String(row.scope || 'site'),
          reason: String(row.reason || ''),
          count: Number(row.count) || 0,
          firstTs: Number(row.first_ts) || 0,
          lastTs: Number(row.last_ts) || 0
        }))
      });
    }

    return json(404, { error: 'not_found' });
  }
}
