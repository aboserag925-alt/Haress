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

// AGENT_HEALTH_URLS is a JSON object of agent -> https URL. Anything else is ignored, so a typo
// leaves an agent silent instead of silently probing the wrong place.
export function healthTargets(env) {
  const raw = env?.AGENT_HEALTH_URLS;
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out = {};
  for (const [agent, url] of Object.entries(parsed)) {
    if (!Object.hasOwn(PROBE_TARGETS, agent) || typeof url !== 'string') continue;
    let parsedUrl;
    try { parsedUrl = new URL(url); } catch { continue; }
    if (parsedUrl.protocol !== 'https:') continue;
    out[agent] = parsedUrl.toString();
  }
  return out;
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
  const targets = healthTargets(env);
  const agents = Object.keys(targets);
  const skipped = Object.keys(PROBE_TARGETS).filter(a => !targets[a]);
  if (!agents.length || !env?.AGENT_HEARTBEAT) return { probed: [], skipped };
  const rows = await Promise.all(agents.map(async agent => {
    const row = await probeOne(agent, targets[agent], fetchImpl);
    row.observedAt = now;
    return row;
  }));
  const stub = env.AGENT_HEARTBEAT.get(env.AGENT_HEARTBEAT.idFromName('hermes'));
  const probed = [];
  for (const row of rows) {
    if (!validateHeartbeat(row, now)) continue;
    try {
      await stub.fetch('https://heartbeat/ingest', { method: 'POST', body: JSON.stringify(row) });
      probed.push({ agent: row.agent, state: row.state });
    } catch { /* the snapshot stays stale, which is the honest reading */ }
  }
  return { probed, skipped };
}
