import { headerSecret, jsonResponse, readJsonBody, supabaseAccess } from './admin-api.js';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const idPattern = new RegExp('^' + uuid + '$', 'i');
const objectPattern = new RegExp('^' + uuid + '[.]pdf$');
const contentPath = new RegExp('^/api/member/books/(' + uuid + ')/content$', 'i');
const privateHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
const bucket = 'haress-paid-books';
const maxPdf = 26214400;
const isId = value => typeof value === 'string' && idPattern.test(value);
const err = (code, error) => jsonResponse(code, { error }, privateHeaders);
const answer = (body) => jsonResponse(200, body, privateHeaders);

async function userFor(request, access, fetchImpl) {
  const match = (request.headers.get('authorization') || '').match(/^Bearer ([A-Za-z0-9._~-]+)$/i);
  if (!match) return null;
  const response = await fetchImpl(access.origin + '/auth/v1/user', {
    headers: { apikey: access.anonKey, Authorization: 'Bearer ' + match[1] },
    redirect: 'manual',
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return null;
  const user = await response.json();
  return isId(user?.id) ? user : null;
}

function ownedRows(access, userId, bookId) {
  const query = new URLSearchParams({
    select: 'user_id,book_id,paid_books!inner(id,title,object_path,available)',
    user_id: 'eq.' + userId,
    'paid_books.available': 'eq.true',
    limit: bookId ? '1' : '200'
  });
  if (bookId) query.set('book_id', 'eq.' + bookId);
  return access.service('/rest/v1/book_ownership?' + query);
}

async function deliverPdf(row, env, access, fetchImpl) {
  const path = row?.paid_books?.object_path;
  if (typeof path !== 'string' || !objectPattern.test(path)) return err(404,'الكتاب غير متاح.');
  const key = headerSecret(env.SUPABASE_SERVICE_ROLE_KEY);
  const source = await fetchImpl(access.origin + '/storage/v1/object/authenticated/' + bucket + '/' + path, {
    headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/pdf' },
    redirect: 'manual',
    signal: AbortSignal.timeout(20000)
  });
  const bytes = Number(source.headers.get('content-length'));
  if (source.status !== 200 || !source.body || !/^application\/pdf(?:\s*;|$)/i.test(source.headers.get('content-type') || '') ||
      !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxPdf) return err(404,'الكتاب غير متاح.');
  return new Response(source.body, {headers: {
    ...privateHeaders, 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="book.pdf"',
    'Content-Length': String(bytes), 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox'
  }});
}

async function grant(request, access, admin) {
  let body;
  try { body = await readJsonBody(request, 1024, 'حجم الطلب كبير.'); }
  catch { return err(400,'بيانات المنح غير صالحة.'); }
  if (!isId(body?.userId) || !isId(body?.bookId) || body?.confirmed !== true)
    return err(400,'اختر حسابًا وكتابًا وأكّد المنح.');
  const userId = body.userId.toLowerCase();
  const bookId = body.bookId.toLowerCase();
  const books = await access.service('/rest/v1/paid_books?select=id&id=eq.' + bookId + '&available=eq.true&limit=1');
  if (!Array.isArray(books) || !books.some(book => book.id === bookId)) return err(404,'الكتاب غير متاح للمنح.');
  // The foreign key requires an existing recipient; idempotent retries never overwrite the actor or timestamp.
  const rows = await access.service('/rest/v1/book_ownership?on_conflict=user_id,book_id&select=book_id,granted_at', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ user_id: userId, book_id: bookId, granted_by: admin.id })
  });
  if (!Array.isArray(rows)) throw new Error('Unexpected grant result');
  return answer({ ok: true, alreadyGranted: rows.length === 0 });
}

export async function bookOwnershipRoute(request, env, fetchImpl) {
  const path = new URL(request.url).pathname;
  const content = contentPath.exec(path);
  const adminCatalog = path === '/api/admin/books';
  const adminGrant = path === '/api/admin/books/grant';
  const list = path === '/api/member/books';
  if (!content && !list && !adminCatalog && !adminGrant) return null;
  if (env?.PAID_BOOKS_ENABLED !== 'true') return err(503,'الكتب المحمية غير متاحة حاليًا.');
  if (request.method !== (adminGrant ? 'POST' : 'GET')) return err(405,'طريقة الطلب غير متاحة.');
  const access = supabaseAccess(env,fetchImpl);
  if (!access) return err(503,'الكتب المحمية غير متاحة حاليًا.');
  try {
    if (adminCatalog || adminGrant) {
      const admin = await access.authenticateAdmin(request);
      if (!isId(admin?.id)) return err(403,'العملية متاحة للمشرفين المصرّح لهم فقط.');
      if (adminGrant) return await grant(request, access, admin);
      const rows = await access.service('/rest/v1/paid_books?select=id,title&available=eq.true&order=title.asc&limit=200');
      return answer({ items: Array.isArray(rows) ? rows.filter(row=>isId(row.id)).map(({id,title})=>({id,title})) : [] });
    }
    const user = await userFor(request, access, fetchImpl);
    if (!user) return err(401,'سجّل الدخول لعرض كتبك.');
    const bookId = content ? content[1].toLowerCase() : null;
    const rows = await ownedRows(access,user.id,bookId);
    const valid = Array.isArray(rows) ? rows.filter(row=>row?.user_id === user.id && row.paid_books?.available === true &&
      isId(row.book_id) && row.book_id === row.paid_books.id) : [];
    if (content) {
      const row = valid.find(item=>item.book_id === bookId);
      return row ? await deliverPdf(row,env,access,fetchImpl) : err(404,'الكتاب غير متاح.');
    }
    return answer({ items: valid.map(row=>({ id:row.book_id,title:row.paid_books.title })) });
  } catch {
    return err(502,'تعذّر الوصول إلى خدمة الكتب.');
  }
}
