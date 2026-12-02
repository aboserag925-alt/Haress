'use strict';

/**
 * AI task approval route served natively by the Cloudflare Worker.
 *
 *   POST /api/admin/ai/tasks/:id/approval   admin records an IMPLEMENT or MERGE decision
 *
 * Port of server/ai/approval-api.js and TaskService.recordHumanApproval
 * (server/ai/task-service.js). The approver is always the verified Supabase admin identity,
 * never a value from the request body. The decision is recorded by the database function
 * record_ai_approval, exactly as on Railway.
 *
 * Returns null when SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or the public key are missing on
 * the Worker, so the request keeps going to Railway.
 */

import { supabaseAccess, jsonResponse, readJsonBody } from './admin-api.js';

const MAX_BYTES = 4096;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 5;
const PATH = /^\/api\/admin\/ai\/tasks\/([0-9a-f-]{36})\/approval$/i;
const JSON_TYPE = /^application\/json(?:\s*;|$)/i;

// Best effort per Worker instance, same limits as Railway (5 per 15 minutes per visitor).
const limits = new Map();
export function resetApprovalRateLimit() { limits.clear(); }
function consume(address, now) {
  if (limits.size > 10000) {
    for (const [key, entry] of limits) if (entry.resetAt <= now) limits.delete(key);
  }
  let entry = limits.get(address);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
    limits.set(address, entry);
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count += 1;
  return true;
}

export async function approvalApiRoute(request, env, fetchImpl) {
  if (!env || env.DEPLOYMENT_ENV !== 'production') return null;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  const match = pathname.match(PATH);
  if (!match) return null;
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return null;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'GET, HEAD, POST, PATCH, DELETE, OPTIONS' } });
  }
  if (request.method !== 'POST') return jsonResponse(405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'POST' });
  const address = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!consume(address, Date.now())) return jsonResponse(429, { error: 'تجاوزت حد المحاولات. حاول لاحقًا.' });
  if (!JSON_TYPE.test(request.headers.get('content-type') || '')) return jsonResponse(415, { error: 'أرسل القرار بصيغة JSON.' });

  try {
    const user = await access.authenticateAdmin(request);
    if (!user) return jsonResponse(403, { error: 'هذه العملية متاحة للمشرفين المصرح لهم فقط.' });
    const input = await readJsonBody(request, MAX_BYTES, 'Request too large');
    const allowed = new Set(['action', 'decision', 'reason']);
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some((key) => !allowed.has(key)) ||
        !['IMPLEMENT', 'MERGE'].includes(input.action) ||
        !['APPROVED', 'REJECTED'].includes(input.decision) ||
        (input.reason !== undefined && typeof input.reason !== 'string') ||
        (input.decision === 'REJECTED' && (!input.reason || !input.reason.trim()))) {
      return jsonResponse(400, { error: 'بيانات الموافقة غير صالحة.' });
    }
    const approvalId = await access.service('/rest/v1/rpc/record_ai_approval', {
      method: 'POST',
      body: JSON.stringify({
        p_task_id: match[1],
        p_actor_user_id: user.id,
        p_action: input.action,
        p_decision: input.decision,
        p_reason: String(input.reason || '').slice(0, 1000)
      })
    });
    return jsonResponse(200, { approvalId });
  } catch (error) {
    const status = error && error.statusCode ? error.statusCode : 409;
    return jsonResponse(status, {
      error: error && error.statusCode ? error.message : 'تعذر تسجيل القرار. تحقق من حالة المهمة وصلاحيات المشرف.'
    });
  }
}
