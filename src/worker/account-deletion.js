import { isOwner, jsonResponse, readJsonBody, supabaseAccess } from './admin-api.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
const respond = (status, body) => jsonResponse(status, body, noStore);
const error = (status, message) => respond(status, { error: message });
const unavailable = 'خدمة طلب الحذف غير متاحة الآن.';
const columns = 'id,requested_at';

async function authenticate(request, access, fetchImpl) {
  const match = (request.headers.get('authorization') || '').match(/^Bearer ([A-Za-z0-9._~-]+)$/i);
  if (!match) return null;
  const response = await fetchImpl(access.origin + '/auth/v1/user', {
    headers: { apikey: access.anonKey, Authorization: 'Bearer ' + match[1] },
    redirect: 'manual',
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return null;
  const data = await response.json();
  return typeof data?.id === 'string' && uuid.test(data.id) ? data : null;
}

async function requestFor(access, userId) {
  const rows = await access.service('/rest/v1/account_deletion_requests?select=' + columns +
    '&user_id=eq.' + encodeURIComponent(userId) + '&limit=1');
  if (!Array.isArray(rows)) throw new Error('Unexpected deletion request response');
  return rows[0] || null;
}

function view(row) {
  return row ? { status: 'pending', reference: row.id, requestedAt: row.requested_at } : { status: 'none' };
}

export async function accountDeletionRoute(request, env, fetchImpl) {
  const path = new URL(request.url).pathname;
  const inbox = path === '/api/admin/account-deletions';
  if (!inbox && path !== '/api/member/account-deletion') return null;
  if (env?.ACCOUNT_DELETION_ENABLED !== 'true') return error(503, unavailable);
  const method = request.method;
  if (inbox ? method !== 'GET' : !['GET', 'POST'].includes(method)) return error(405, 'طريقة الطلب غير متاحة.');
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return error(503, unavailable);
  try {
    if (inbox) {
      const admin = await access.authenticateAdmin(request);
      if (!admin || !isOwner(admin, env)) return error(403, 'هذه القائمة متاحة للمالك فقط.');
      const rows = await access.service('/rest/v1/account_deletion_requests?select=id,user_id,requested_at&order=requested_at.asc&limit=100');
      if (!Array.isArray(rows)) throw new Error('Unexpected inbox response');
      return respond(200, { items: rows.map(row=>({ ...view(row), userId: row.user_id })) });
    }
    const user = await authenticate(request, access, fetchImpl);
    if (!user) return error(401, 'سجّل الدخول للحساب الذي تريد حذفَه.');
    if (method === 'GET') return respond(200, view(await requestFor(access, user.id)));
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || ''))
      return error(415, 'بيانات الطلب غير صالحة.');
    let body;
    try { body = await readJsonBody(request, 512, 'حجم الطلب كبير.'); }
    catch { return error(400, 'بيانات الطلب غير صالحة.'); }
    if (body?.confirmed !== true || Object.keys(body).length !== 1)
      return error(400, 'أكّد طلب حذف حسابك وبياناته.');
    // Ignore retries atomically. Only the verified session supplies the ID.
    await access.service('/rest/v1/account_deletion_requests?on_conflict=user_id', {
      method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ user_id: user.id })
    });
    const row = await requestFor(access, user.id);
    if (!row) return error(502, 'تعذّر تأكيد حفظ الطلب. يمكنك المحاولة مرة أخرى.');
    return respond(200, view(row));
  } catch {
    return error(502, unavailable);
  }
}
