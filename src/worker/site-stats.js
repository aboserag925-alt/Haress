/**
 * Private visitor counters for the site.
 *
 * One Durable Object holds every counter in its own SQLite storage, which the Worker platform
 * already provides for this project (the media bot queue uses the same mechanism). No third-party
 * tracker, no cookies, no new paid service, and nothing public: the counters are written by a
 * fire-and-forget beacon and read only through the admin gate.
 *
 * Storage shape: one row per (day, kind, name) with a hit count.
 *   kind = 'page'  name = the page path, e.g. /v3/
 *   kind = 'item'  name = the library item id that was opened
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NAME = 120;

/**
 * The only page names the beacon may count.
 *
 * A page name arrives from the browser, so anything the visitor's address bar says could be
 * written into the counter: a scanner probing /wp-login.php would create a row, and a script
 * could fill the store with invented names. The list is the site's own pages, and a test keeps it
 * in step with the .html files that actually ship in app/v3.
 */
export const TRACKED_PAGES = new Set([
  '/',
  '/index.html',
  '/v3/',
  '/v3/index.html',
  '/v3/about.html',
  '/v3/offline.html',
  '/v3/contact.html',
  '/v3/privacy.html',
  '/v3/refund.html',
  '/v3/subscription.html',
  '/v3/terms.html',
  '/v3/text-reader.html',
  '/v3/forum.html',
  '/v3/search.html',
  '/v3/reels.html',
  '/books-reader.html'
]);

// A library item is counted by its id, never by its Arabic title: ids are short ASCII tokens
// ("bukhari-12", "majlis-007", "52"), titles are free text and would let any visitor name rows.
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;

// A day may collect this many distinct names per kind before new ones are ignored. Repeat views of
// a name already seen that day still count, so real traffic is never lost.
export const NEW_NAMES_PER_DAY = { page: 40, item: 300 };

/** Null when the name may be counted, otherwise the reason it may not. */
export function trackNameProblem(kind, name) {
  const value = String(name || '');
  if (!value || value.length > MAX_NAME) return 'name';
  if (kind === 'item') return ITEM_ID.test(value) ? null : 'item';
  return TRACKED_PAGES.has(value) ? null : 'page';
}

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export class SiteStats {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS views (
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, kind, name)
    )`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/hit') {
      if (request.method !== 'POST') return json(405, { error: 'method' });
      let body = null;
      try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
      const day = String((body && body.day) || '').slice(0, 10);
      if (!DAY.test(day)) return json(400, { error: 'day' });
      const kind = body.kind === 'item' ? 'item' : 'page';
      const name = String((body && body.name) || '').slice(0, MAX_NAME);
      const problem = trackNameProblem(kind, name);
      if (problem) return json(400, { error: problem });
      const known = this.sql.exec('SELECT 1 AS seen FROM views WHERE day = ? AND kind = ? AND name = ?', day, kind, name).toArray();
      if (!known.length) {
        const cap = NEW_NAMES_PER_DAY[kind] || 0;
        const used = this.sql.exec('SELECT count(*) AS n FROM views WHERE day = ? AND kind = ?', day, kind).one();
        if (Number(used && used.n) >= cap) return new Response(null, { status: 204 });
      }
      this.sql.exec(
        'INSERT INTO views (day, kind, name, hits) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, name) DO UPDATE SET hits = hits + 1',
        day, kind, name
      );
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/cache') {
      const key = String(url.searchParams.get('key') || '').slice(0, 40);
      if (!key) return json(400, { error: 'key' });
      if (request.method === 'GET') {
        const row = this.sql.exec('SELECT value, updated_at FROM cache WHERE key = ?', key).toArray()[0];
        if (!row) return json(404, { error: 'miss' });
        let value = null;
        try { value = JSON.parse(row.value); } catch { return json(404, { error: 'miss' }); }
        return json(200, { value, updatedAt: Number(row.updated_at) || 0 });
      }
      if (request.method === 'POST') {
        let body = null;
        try { body = await request.json(); } catch { return json(400, { error: 'body' }); }
        if (!body || typeof body.value === 'undefined') return json(400, { error: 'value' });
        this.sql.exec(
          'INSERT INTO cache (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
          key, JSON.stringify(body.value), Number(body.updatedAt) || Date.now()
        );
        return new Response(null, { status: 204 });
      }
      return json(405, { error: 'method' });
    }
    if (url.pathname === '/series') {
      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 14, 1), 90);
      const from = String(url.searchParams.get('from') || '').slice(0, 10);
      const start = DAY.test(from) ? from : '0000-00-00';
      const rows = this.sql.exec(
        'SELECT day, SUM(hits) AS hits FROM views WHERE kind = ? AND day >= ? GROUP BY day ORDER BY day ASC',
        url.searchParams.get('kind') === 'item' ? 'item' : 'page', start
      ).toArray();
      const byDay = new Map(rows.map((row) => [row.day, Number(row.hits) || 0]));
      const out = [];
      // `from` is the first day of the range, so the last one is days - 1 later.
      const base = DAY.test(from) ? new Date(Date.parse(from + 'T12:00:00Z') + (days - 1) * 86400000) : new Date();
      for (let i = days - 1; i >= 0; i -= 1) {
        const d = new Date(base.getTime() - i * 86400000);
        const key = d.toISOString().slice(0, 10);
        out.push({ day: key, hits: byDay.get(key) || 0 });
      }
      return json(200, { days: out });
    }
    if (url.pathname === '/summary') {
      const today = String(url.searchParams.get('today') || '').slice(0, 10);
      const yesterday = String(url.searchParams.get('yesterday') || '').slice(0, 10);
      const weekAgo = String(url.searchParams.get('weekAgo') || '').slice(0, 10);
      const sum = (where, args) => {
        const row = this.sql.exec('SELECT COALESCE(SUM(hits), 0) AS n FROM views WHERE kind = \'page\' ' + where, ...args).one();
        return Number(row && row.n) || 0;
      };
      const todayCount = DAY.test(today) ? sum('AND day = ?', [today]) : 0;
      const yesterdayCount = DAY.test(yesterday) ? sum('AND day = ?', [yesterday]) : 0;
      const weekCount = DAY.test(weekAgo) ? sum('AND day >= ?', [weekAgo]) : 0;
      const total = sum('', []);
      const topPages = this.sql.exec(
        'SELECT name, SUM(hits) AS hits FROM views WHERE kind = \'page\' AND day >= ? GROUP BY name ORDER BY hits DESC LIMIT 8',
        DAY.test(weekAgo) ? weekAgo : '0000-00-00'
      ).toArray().map((row) => ({ name: row.name, hits: Number(row.hits) || 0 }));
      const topItems = this.sql.exec(
        'SELECT name, SUM(hits) AS hits FROM views WHERE kind = \'item\' AND day >= ? GROUP BY name ORDER BY hits DESC LIMIT 8',
        DAY.test(weekAgo) ? weekAgo : '0000-00-00'
      ).toArray().map((row) => ({ name: row.name, hits: Number(row.hits) || 0 }));
      return json(200, { today: todayCount, yesterday: yesterdayCount, week: weekCount, total, topPages, topItems });
    }
    return json(404, { error: 'not found' });
  }
}

/** The calendar day in Cairo, which is the day the sheikh and his students live in. */
export function cairoDay(date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date || new Date());
  const get = (type) => (parts.find((part) => part.type === type) || {}).value;
  return get('year') + '-' + get('month') + '-' + get('day');
}

export function dayOffset(day, days) {
  const base = new Date(day + 'T12:00:00Z');
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}
