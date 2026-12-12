'use strict';

/**
 * مخزن اشتراكات تنبيه الأذان — Durable Object واحد بتخزين SQLite.
 *
 * اللي بيتخزن هو أقل قدر يكفي لإرسال تنبيه في وقته:
 *   - معرّف اشتراك OneSignal (نص تقني، ليس بريدًا ولا اسمًا ولا حسابًا)
 *   - إحداثيات مقرّبة لدقيقتين عشريتين (نحو كيلومتر) لحساب المواقيت
 *   - المنطقة الزمنية وطريقة حساب المواقيت ومذهب العصر
 * ولا يُخزَّن عنوان IP ولا شيء يربط الاشتراك بصاحبه. الحذف عند إيقاف التنبيه حذف نهائي
 * لصف الاشتراك، ولا يبقى منه شيء.
 *
 * كائن واحد لكل الاشتراكات (idFromName('adhan')): القراءة كل دقيقة قراءة واحدة صغيرة،
 * ولو زاد العدد عن سقف الخطة المجانية في OneSignal يُرفض الجديد بدل أن ينكسر الإرسال.
 */

export const MAX_SUBSCRIBERS = 10000;
const SENT_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export class AdhanPush {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS subscribers (
      id TEXT PRIMARY KEY,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      timezone TEXT NOT NULL,
      method TEXT NOT NULL,
      madhab TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    // مفتاح واحد لكل (مشترك/صلاة/يوم): إعادة تشغيل الـcron لا ترسل التنبيه مرتين.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sent (
      key TEXT PRIMARY KEY,
      sent_at INTEGER NOT NULL
    )`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'POST') return json(405, { error: 'method' });
    let body = null;
    try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
    const now = Number(body && body.now) || Date.now();

    if (url.pathname === '/subscribe') return this.subscribe(body, now);
    if (url.pathname === '/unsubscribe') return this.unsubscribe(body);
    if (url.pathname === '/due') return this.due(now);
    if (url.pathname === '/sent') return this.markSent(body, now);
    if (url.pathname === '/count') {
      return json(200, { count: this.sql.exec('SELECT count(*) AS n FROM subscribers').one().n });
    }
    return json(404, { error: 'path' });
  }

  subscribe(body, now) {
    const id = String((body && body.id) || '').trim();
    const latitude = Number(body && body.latitude);
    const longitude = Number(body && body.longitude);
    const timezone = String((body && body.timezone) || '').trim().slice(0, 64);
    const method = ['auto', 'egypt', 'umm', 'mwl'].includes(body && body.method) ? body.method : 'auto';
    const madhab = (body && body.madhab) === 'hanafi' ? 'hanafi' : 'shafi';
    if (!id || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !timezone) {
      return json(400, { error: 'fields' });
    }
    const existing = this.sql.exec('SELECT 1 FROM subscribers WHERE id = ?', id).toArray().length > 0;
    if (!existing) {
      const count = this.sql.exec('SELECT count(*) AS n FROM subscribers').one().n;
      if (count >= MAX_SUBSCRIBERS) return json(429, { error: 'limit' });
    }
    // إعادة التسجيل (زيارة جديدة أو موقع تغيّر) تحدّث الصف نفسه ولا تضيف اشتراكًا ثانيًا.
    this.sql.exec(
      `INSERT INTO subscribers (id, latitude, longitude, timezone, method, madhab, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         latitude = excluded.latitude,
         longitude = excluded.longitude,
         timezone = excluded.timezone,
         method = excluded.method,
         madhab = excluded.madhab,
         updated_at = excluded.updated_at`,
      id, latitude, longitude, timezone, method, madhab, now, now
    );
    return json(200, { ok: true, created: !existing });
  }

  unsubscribe(body) {
    const id = String((body && body.id) || '').trim();
    if (!id) return json(400, { error: 'fields' });
    const existing = this.sql.exec('SELECT 1 FROM subscribers WHERE id = ?', id).toArray().length > 0;
    if (existing) {
      this.sql.exec('DELETE FROM subscribers WHERE id = ?', id);
      this.sql.exec('DELETE FROM sent WHERE key LIKE ?', id + '|%');
    }
    return json(200, { ok: true, removed: existing });
  }

  due(now) {
    const subscribers = this.sql.exec(
      'SELECT id, latitude, longitude, timezone, method, madhab FROM subscribers'
    ).toArray();
    const sent = this.sql.exec(
      'SELECT key FROM sent WHERE sent_at >= ?', now - SENT_RETENTION_MS
    ).toArray().map(row => row.key);
    return json(200, { subscribers, sent });
  }

  markSent(body, now) {
    const keys = Array.isArray(body && body.keys) ? body.keys : [];
    let marked = 0;
    for (const key of keys) {
      const text = String(key || '').slice(0, 160);
      if (!text) continue;
      this.sql.exec('INSERT OR IGNORE INTO sent (key, sent_at) VALUES (?, ?)', text, now);
      marked += 1;
    }
    this.sql.exec('DELETE FROM sent WHERE sent_at < ?', now - SENT_RETENTION_MS);
    return json(200, { ok: true, marked });
  }
}
