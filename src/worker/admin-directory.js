/**
 * Usernames for the admin sign-in.
 *
 * Supervisors should not have to type an email address to get in. This object maps a short
 * username to the email of a real account; the password never comes near it, and the sign-in
 * itself still happens against Supabase Auth with the resolved email.
 *
 * It lives in the Worker's own Durable Object storage (the same SQLite mechanism the media queue
 * uses), so no Supabase schema is touched.
 */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,23}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export function validUsername(value) {
  return USERNAME.test(normalizeUsername(value));
}

export function validEmail(value) {
  return EMAIL.test(String(value || '').trim());
}

export class AdminDirectory {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      actor_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      target TEXT,
      detail TEXT
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usernames (
      username TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/audit') {
      if (request.method === 'POST') {
        let body = null;
        try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
        const action = String((body && body.action) || '').slice(0, 60);
        if (!action) return json(400, { error: 'action' });
        /* الفاعل من هيدر يضعه الـWorker بعد التحقق من الجلسة، ولا يُقرأ من الجسم أبدًا:
           أي جسم يمرَّر إلى هنا لا يستطيع أن ينسب فعلًا لغيره. */
        this.sql.exec(
          'INSERT INTO audit (ts, actor_id, actor_email, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)',
          new Date().toISOString(),
          String(request.headers.get('x-haress-actor-id') || '').slice(0, 80),
          String(request.headers.get('x-haress-actor-email') || '').slice(0, 160),
          action,
          String((body && body.target) || '').slice(0, 160),
          String((body && body.detail) || '').slice(0, 300)
        );
        return new Response(null, { status: 204 });
      }
      if (request.method === 'GET') {
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200);
        const rows = this.sql.exec('SELECT id, ts, actor_id, actor_email, action, target, detail FROM audit ORDER BY id DESC LIMIT ?', limit).toArray();
        return json(200, { items: rows });
      }
      return json(405, { error: 'method' });
    }
    if (url.pathname === '/lookup') {
      if (request.method !== 'POST') return json(405, { error: 'method' });
      let body = null;
      try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
      const username = normalizeUsername(body && body.username);
      if (!validUsername(username)) return json(404, { error: 'not found' });
      const row = this.sql.exec('SELECT email FROM usernames WHERE username = ?', username).toArray()[0];
      if (!row) return json(404, { error: 'not found' });
      return json(200, { username, email: row.email });
    }
    if (url.pathname === '/list') {
      if (request.method !== 'GET') return json(405, { error: 'method' });
      const rows = this.sql.exec('SELECT username, email, updated_at FROM usernames ORDER BY username ASC').toArray();
      return json(200, { items: rows.map((row) => ({ username: row.username, email: row.email, updated_at: row.updated_at })) });
    }
    if (url.pathname === '/save') {
      if (request.method !== 'POST') return json(405, { error: 'method' });
      let body = null;
      try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
      const username = normalizeUsername(body && body.username);
      const email = String((body && body.email) || '').trim().toLowerCase();
      if (!validUsername(username)) return json(400, { error: 'username' });
      if (!validEmail(email)) return json(400, { error: 'email' });
      this.sql.exec('DELETE FROM usernames WHERE email = ? AND username <> ?', email, username);
      this.sql.exec(
        'INSERT INTO usernames (username, email, updated_at) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at',
        username, email, new Date().toISOString()
      );
      return json(200, { username, email });
    }
    if (url.pathname === '/delete') {
      if (request.method !== 'POST') return json(405, { error: 'method' });
      let body = null;
      try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
      const username = normalizeUsername(body && body.username);
      if (!validUsername(username)) return json(400, { error: 'username' });
      this.sql.exec('DELETE FROM usernames WHERE username = ?', username);
      return json(200, { removed: username });
    }
    if (url.pathname === '/seed') {
      if (request.method !== 'POST') return json(405, { error: 'method' });
      let body = null;
      try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
      const email = String((body && body.email) || '').trim().toLowerCase();
      if (!validEmail(email)) return json(400, { error: 'email' });
      const existing = this.sql.exec('SELECT count(*) AS n FROM usernames').toArray()[0];
      if (Number(existing && existing.n) > 0) return json(200, { seeded: false });
      this.sql.exec('INSERT INTO usernames (username, email, updated_at) VALUES (?, ?, ?)', 'admin', email, new Date().toISOString());
      return json(200, { seeded: true, username: 'admin', email });
    }
    return json(404, { error: 'not found' });
  }
}
