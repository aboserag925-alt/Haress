/**
 * GET /api/supervisors/visits — page-opening counts for the supervisors' app.
 *
 * Only the supervisors' server calls this, with its own read-only token (SUPERVISOR_VISITS_TOKEN,
 * a Worker secret). The answer carries day totals alone: no page names, no accounts, nothing about
 * a visitor. Without the secret the route does not exist.
 */
import { cairoDay, dayOffset } from './site-stats.js';

const DAYS = 30;

function answer(status, payload, headers) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

/** Compares digests, so neither the length nor the content of the secret shows in the timing. */
async function sameSecret(given, expected) {
  const digest = async (value) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [left, right] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

export async function visitsRoute(request, env) {
  if (new URL(request.url).pathname !== '/api/supervisors/visits') return null;
  const secret = env && env.SUPERVISOR_VISITS_TOKEN;
  if (!secret || !env.SITE_STATS) return null;
  if (request.method !== 'GET') return answer(405, { error: 'method' }, { Allow: 'GET' });
  const given = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!(await sameSecret(given, secret))) return answer(401, { error: 'unauthorized' });

  const today = cairoDay();
  const stub = env.SITE_STATS.get(env.SITE_STATS.idFromName('site'));
  try {
    const [summary, series] = await Promise.all([
      stub.fetch('https://site-stats/summary?today=' + today + '&yesterday=' + dayOffset(today, -1) + '&weekAgo=' + dayOffset(today, -6)),
      stub.fetch('https://site-stats/series?kind=page&days=' + DAYS + '&from=' + dayOffset(today, -(DAYS - 1)))
    ].map(async (reply) => {
      const res = await reply;
      if (!res.ok) throw new Error('site stats unavailable');
      return res.json();
    }));
    return answer(200, {
      today: summary.today, yesterday: summary.yesterday, week: summary.week, total: summary.total, series: series.days
    });
  } catch {
    // A failed read is an error, never a zero.
    return answer(502, { error: 'unavailable' });
  }
}
