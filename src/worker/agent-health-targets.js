// Monitoring addresses are configuration, not code: adding one here starts the next probe tick, with
// no deploy and no restart. Removing one puts the agent back to "not configured".
import { jsonResponse, readJsonBody, recordAudit } from './admin-api.js';
import { effectiveTargets, healthTargets, sanitizeTargets } from './agent-health-probe.js';
import { readHeartbeat } from './agent-heartbeat.js';

const AGENTS = ['hermes', 'crewai', 'opencode', 'center'];

export async function agentHealthTargetsRoute(request, access, env) {
  if (!['GET', 'PUT'].includes(request.method)) {
    return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET, PUT' });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse(403, { error: 'هذه الصفحة للمشرفين المصرح لهم فقط.' });
  const heartbeat = env && env.AGENT_HEARTBEAT;
  if (!heartbeat) return jsonResponse(503, { error: 'خدمة الوكلاء غير مهيأة.' });
  const stub = heartbeat.get(heartbeat.idFromName('hermes'));

  if (request.method === 'GET') {
    let stored = {};
    try {
      const res = await stub.fetch('https://heartbeat/targets');
      if (res.ok) stored = sanitizeTargets((await res.json())?.targets);
    } catch { /* an unreadable store reads as nothing stored */ }
    return jsonResponse(200, {
      stored,
      variable: healthTargets(env),
      effective: await effectiveTargets(env),
      unconfigured: AGENTS.filter(a => !(a in stored) && !(a in healthTargets(env))),
      runtime: await readHeartbeat(env)
    }, { 'Cache-Control': 'no-store' });
  }

  const body = await readJsonBody(request, 4096, 'حجم الطلب كبير.');
  const asked = body && typeof body === 'object' && !Array.isArray(body) ? body.targets : null;
  if (!asked || typeof asked !== 'object' || Array.isArray(asked)) {
    return jsonResponse(400, { error: 'أرسل {"targets":{"hermes":"https://…"}}.' });
  }
  const targets = sanitizeTargets(asked);
  if (Object.keys(targets).length !== Object.keys(asked).length) {
    return jsonResponse(400, { error: 'عنوان غير صالح: https فقط، وللوكلاء المعروفين فقط (hermes, crewai, opencode, center).' });
  }
  const answer = await stub.fetch('https://heartbeat/targets', { method: 'PUT', body: JSON.stringify({ targets }) });
  if (!answer.ok) return jsonResponse(502, { error: 'تعذر حفظ العناوين.' });
  await recordAudit(env, admin, 'agent_health_targets_saved', 'agent_health_targets', Object.keys(targets).join(',') || 'none');
  return jsonResponse(200, { targets, note: 'المراقبة تبدأ في الدورة التالية.' });
}
