/**
 * Cross-isolate attempt counter for the admin sign-in.
 *
 * The limiter in admin-login.js was a Map in the isolate's memory. Cloudflare runs many isolates
 * for the same Worker, so a password spray spread over them got ten attempts per isolate instead
 * of ten attempts per address, which is the number that makes spraying expensive. This Durable
 * Object keeps one counter per client address in its own SQLite storage, so every isolate asks
 * the same object and the window holds under scale.
 *
 * Nothing about the account is stored here: the key is the client address, the value is a count
 * and the moment the window ends.
 */
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 10;
const MAX_ADDRESS = 64;
const PRUNE_BATCH = 200;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export class AdminLoginLimiter {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS attempts (
      address TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at INTEGER NOT NULL
    )`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/consume') return json(404, { error: 'not_found' });
    if (request.method !== 'POST') return json(405, { error: 'method' });

    let body = null;
    try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
    const address = String((body && body.address) || '').trim().slice(0, MAX_ADDRESS);
    if (!address) return json(400, { error: 'address' });

    const now = Date.now();
    // One statement, so two isolates asking at the same moment cannot both read the old count.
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

    // Expired rows would otherwise collect one row per address that ever tried.
    this.sql.exec(
      'DELETE FROM attempts WHERE address IN (SELECT address FROM attempts WHERE reset_at <= ? LIMIT ?)',
      now, PRUNE_BATCH
    );

    return json(200, {
      allowed: count <= LIMIT,
      count,
      retry_after_ms: Math.max(0, resetAt - now)
    });
  }
}
