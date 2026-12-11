// A cron can only report what it actually observed. Each configured agent gets one GET against its
// own health endpoint, and the recorded state comes from that answer, never from a fixed value:
// no URL configured means no heartbeat for that agent, which reads as "no signal" and is the truth.
import { validateHeartbeat } from './agent-heartbeat.js';

export const PROBE_TARGETS = Object.freeze({
  hermes: { ready: 'gateway_running', down: 'gateway_stopped' },
  crewai: { ready: 'lab_ready', down: 'lab_unavailable' },
  opencode: { ready: 'installed', down: 'unavailable' },
  center: { ready: 'queue_ready', down: 'queue_unavailable' }
});

const TIMEOUT_MS = 5000;
const MAX_BODY = 4096;
const countKeys = ['done', 'failed', 'queued', 'running'];

function validCounts(c) {
  return c && typeof c === 'object' && !Array.isArray(c) &&
    Object.keys(c).sort().join(',') === countKeys.join(',') &&
    Object.values(c).every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000000);
}

function validWorkers(w) {
  return w && typeof w === 'object' && !Array.isArray(w) &&
    Object.keys(w).sort().join(',') === 'omaar,seragg' && validCounts(w.omaar) && validCounts(w.seragg);
}

// A target map is a JSON object of agent -> https URL. Anything else is ignored, so a typo leaves an
// agent unwatched instead of silently probing the wrong place.
export function sanitizeTargets(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const [agent, url] of Object.entries(input)) {
    if (!Object.hasOwn(PROBE_TARGETS, agent) || typeof url !== 'string') continue;
    let parsedUrl;
    try { parsedUrl = new URL(url); } catch { continue; }
    if (parsedUrl.protocol !== 'https:') continue;
    out[agent] = parsedUrl.toString();
  }
  return out;
}

// The deploy-time variable. Kept as the seed, and as the way to pin an address in code.
export function healthTargets(env) {
  const raw = env?.AGENT_HEALTH_URLS;
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return {}; }
  return sanitizeTargets(parsed);
}

// Addresses added at runtime live in the heartbeat object, so a new agent starts being watched on
// the next tick without a deploy. A stored address wins over the variable for the same agent.
export async function effectiveTargets(env) {
  const fromVariable = healthTargets(env);
  if (!env?.AGENT_HEARTBEAT) return fromVariable;
  try {
    const stub = env.AGENT_HEARTBEAT.get(env.AGENT_HEARTBEAT.idFromName('hermes'));
    const res = await stub.fetch('https://heartbeat/targets');
    if (!res.ok) return fromVariable;
    const body = await res.json();
    return { ...fromVariable, ...sanitizeTargets(body?.targets) };
  } catch { return fromVariable; }
}

async function probeOne(agent, url, fetchImpl) {
  let ok = false, body = null;
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (res && res.ok) {
      const text = await res.text();
      if (typeof text === 'string' && text.length <= MAX_BODY) {
        try { body = JSON.parse(text); } catch { body = null; }
      }
      // An explicit ok:true is the bar. A 200 from a proxy or a login page proves nothing.
      if (body && body.ok === true) ok = true;
    }
  } catch { ok = false; }
  const target = PROBE_TARGETS[agent];
  const row = { agent, observedAt: 0, state: ok ? target.ready : target.down };
  if (agent === 'center') {
    if (ok && validCounts(body.counts)) {
      row.counts = Object.fromEntries(countKeys.map(k => [k, body.counts[k]]));
      if (validWorkers(body.workers) &&
        countKeys.every(k => body.workers.omaar[k] + body.workers.seragg[k] === row.counts[k])) {
        row.workers = {
          omaar: Object.fromEntries(countKeys.map(k => [k, body.workers.omaar[k]])),
          seragg: Object.fromEntries(countKeys.map(k => [k, body.workers.seragg[k]]))
        };
      }
    } else {
      // The snapshot shape needs an explicit counts field for the center, even when there are none.
      row.state = target.down;
      row.counts = null;
    }
  }
  return row;
}

export async function runHealthProbe(env, fetchImpl = globalThis.fetch, now = Date.now()) {
  if (!env?.AGENT_HEARTBEAT) return { probed: [], rejected: [], unconfigured: [], watched: [] };
  const targets = await effectiveTargets(env);
  const agents = Object.keys(PROBE_TARGETS);
  const watched = agents.filter(a => targets[a]);
  const rows = await Promise.all(agents.map(async agent => {
    if (!targets[agent]) {
      // Recorded as unwatched, with the time we last checked for an address, and never as down.
      const row = { agent, observedAt: now, state: 'not_configured' };
      if (agent === 'center') row.counts = null;
      return row;
    }
    const row = await probeOne(agent, targets[agent], fetchImpl);
    row.observedAt = now;
    return row;
  }));
  const stub = env.AGENT_HEARTBEAT.get(env.AGENT_HEARTBEAT.idFromName('hermes'));
  const probed = [], rejected = [], unconfigured = [];
  for (const row of rows) {
    if (!validateHeartbeat(row, now, { allowUnconfigured: true })) {
      rejected.push({ agent: typeof row?.agent === 'string' ? row.agent : null, reason: 'invalid_snapshot' });
      continue;
    }
    let accepted = false, status = 0;
    try {
      const res = await stub.fetch('https://heartbeat/ingest', { method: 'POST', body: JSON.stringify(row) });
      status = res ? res.status : 0;
      if (res && res.ok) {
        // The store answers 200 only when it kept the row; 409 means a newer snapshot already won.
        try { accepted = (await res.json())?.accepted === true; } catch { accepted = false; }
      }
    } catch {
      rejected.push({ agent: row.agent, reason: 'ingest_failed' });
      continue;
    }
    if (!accepted) {
      rejected.push({ agent: row.agent, reason: status === 409 ? 'stale_snapshot' : 'ingest_refused' });
      continue;
    }
    if (row.state === 'not_configured') unconfigured.push(row.agent);
    else probed.push({ agent: row.agent, state: row.state });
  }
  return { probed, rejected, unconfigured, watched };
}
