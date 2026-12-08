/**
 * معاينة محلية لمنتدى الحوار — بلا Supabase وبلا نشر.
 *
 *   node scripts/forum-preview.mjs [--port 4180]
 *
 * يخدم صفحات الموقع من app/ ويجيب على /api/forum/* من بيانات تجريبية في الذاكرة،
 * حتى يُرى المنتدى كاملًا (زائر / عضو / مشرف) قبل أي دمج أو نشر. شريط أسفل الصفحة
 * يبدّل الدور. هذا الملف أداة تطوير فقط ولا يعمل في الإنتاج.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'app');
const port = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 4180);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const now = Date.now();
const iso = (minutesAgo) => new Date(now - minutesAgo * 60000).toISOString();

const groups = [
  { slug: 'open-dialogue', title: 'منتدى الحوار المفتوح', summary: 'حوار بالحسنى مع المخالفين، بضوابط أهل العلم وأدب المناظرة. القراءة للجميع والكتابة للمسجلين.' },
  { slug: 'doubts', title: 'قسم الشبهات والردود', summary: 'شبهات تُورد على الإسلام أو على منهج أهل السنة، وردود المحاورين المعتمدين، بإشراف الشيخ الدكتور خالد الحارس.' },
  { slug: 'duat', title: 'ملتقى الدعاة وطلاب العلم', summary: 'مقالات ومساهمات الدعاة وطلاب العلم، وملخصات وفوائد يراجعها المشرفون.' }
];

const categories = [
  { slug: 'nukraniyyun', group: 'open-dialogue', title: 'النكرانيون', summary: 'من ينكر حجية السنة النبوية ويحتج بالقرآن وحده، وما يُورد عليه.', review_required: false, read_only: false },
  { slug: 'rawafid', group: 'open-dialogue', title: 'الروافض', summary: 'حوار علمي مع الشيعة الإمامية، وبيان ما يخالفون فيه أهل السنة بالدليل.', review_required: false, read_only: false },
  { slug: 'ahbash', group: 'open-dialogue', title: 'الأحباش', summary: 'منهج جمعية الأحباش ومخالفاتهم لأهل السنة في العقيدة والمنهج.', review_required: false, read_only: false },
  { slug: 'sufiyya', group: 'open-dialogue', title: 'الصوفية', summary: 'الغلو في الأولياء والأوراد، والفرق بين التصوف السني وما أحدثه المتأخرون.', review_required: false, read_only: false },
  { slug: 'ashaira', group: 'open-dialogue', title: 'الأشاعرة', summary: 'مسائل الصفات والقدر بين الأشعرية وأهل السنة، بالأدب والدليل.', review_required: false, read_only: false },
  { slug: 'mulhida', group: 'open-dialogue', title: 'الملاحدة', summary: 'شبهات الملاحدة حول وجود الله والنبوة والغيب، والرد عليها.', review_required: false, read_only: false },
  { slug: 'nasara', group: 'open-dialogue', title: 'النصارى', summary: 'حوار مع النصارى في التوحيد والتثليث والكتب والأناجيل.', review_required: false, read_only: false },
  { slug: 'shubuhat', group: 'doubts', title: 'الشبهات والردود', summary: 'تُعرض الشبهة ويُكتب الرد عليها. كل مشاركة تُراجع قبل النشر.', review_required: true, read_only: false },
  { slug: 'maqalat', group: 'duat', title: 'مقالات الدعاة', summary: 'مقالات دعوية وعلمية من الدعاة.', review_required: false, read_only: false },
  { slug: 'musahamat', group: 'duat', title: 'مساهمات طلاب العلم', summary: 'فوائد ومساهمات وملخصات يشاركها طلاب العلم.', review_required: false, read_only: false }
];

let threads = [
  { id: 't-1001', category: 'shubuhat', title: 'شبهة حول حديث الغدير: عرض ومناقشة', author: 'الشيخ إبراهيم جفجاف', status: 'published', pinned: true, locked: false, created_at: iso(1440), last_activity_at: iso(120) },
  { id: 't-1002', category: 'shubuhat', title: 'دعوى تعارض السنة مع القرآن في آية الرجم', author: 'أبو عبد الله', status: 'published', pinned: false, locked: false, created_at: iso(900), last_activity_at: iso(240) },
  { id: 't-1003', category: 'shubuhat', title: 'الشبهة العقلية حول النصوص: مراجعة المنهج', author: 'طالب علم', status: 'pending', pinned: false, locked: false, created_at: iso(60), last_activity_at: iso(60) },
  { id: 't-2001', category: 'rawafid', title: 'منهج الاستدلال عند الشيعة في مسائل الإمامة', author: 'أبو عبد الله', status: 'published', pinned: false, locked: false, created_at: iso(600), last_activity_at: iso(180) },
  { id: 't-2002', category: 'nasara', title: 'سؤال عن معنى «ابن الله» في الترجمات', author: 'أخ في الله', status: 'published', pinned: false, locked: false, created_at: iso(300), last_activity_at: iso(200) },
  { id: 't-3001', category: 'maqalat', title: 'خطبة الجمعة: أثر الدعاء في تثبيت القلب', author: 'الشيخ إبراهيم جفجاف', status: 'published', pinned: false, locked: false, created_at: iso(2000), last_activity_at: iso(500) }
];

let posts = [
  { id: 'p-1', thread: 't-1001', author: 'الشيخ إبراهيم جفجاف', status: 'published', created_at: iso(1440), body: 'الحمد لله والصلاة والسلام على رسول الله.\n\nهذه الشبهة تُبنى على فهم ناقص للسياق، وقد ردّ عليها أهل العلم من عشرات الطرق. أنقل هنا ملخصًا:\n\nأولًا: الحديث ثابت من طرق كثيرة، والكلام في تصحيحه مفروغ منه عند أهل الصناعة.\nثانيًا: الفهم المذكور يُخالف ما استقر عليه عمل الصحابة.\n\nونحن في هذا المنتدى نرحّب بالحوار الهادئ، ونرجو من المخالف أن يكتب بأدب وبالدليل.' },
  { id: 'p-2', thread: 't-1001', author: 'أبو عبد الله', status: 'published', created_at: iso(300), body: 'جزاك الله خيرًا يا شيخ. هل أستطيع أن أضيف نقاطًا حول طريق آخر للحديث؟' },
  { id: 'p-3', thread: 't-1002', author: 'أبو عبد الله', status: 'published', created_at: iso(900), body: 'الدعوى المذكورة تعتمد على إسقاط السنة كلها إذا وجدنا اختلافًا ظاهريًا في موضع واحد، وهذا منهج غير علمي.' },
  { id: 'p-4', thread: 't-1003', author: 'طالب علم', status: 'pending', created_at: iso(60), body: 'أضع هنا ملخصًا للمراجعة قبل النشر إن شاء الله.' },
  { id: 'p-5', thread: 't-2001', author: 'أبو عبد الله', status: 'published', created_at: iso(600), body: 'أول مسألة تُبحث: من يملك تعيين الإمام؟ والكلام فيها يبدأ من النص لا من العقل.' },
  { id: 'p-6', thread: 't-2001', author: 'طالب علم', status: 'published', created_at: iso(180), body: 'أضيف نقلًا عن شيخ الإسلام في المنهج، مع تصرف يسير.' },
  { id: 'p-7', thread: 't-2002', author: 'أخ في الله', status: 'published', created_at: iso(300), body: 'الترجمة التي ذكرت لا تُلزمنا، والنص اليوناني نفسه لا يحتمل ما ادّعوه.' },
  { id: 'p-8', thread: 't-3001', author: 'الشيخ إبراهيم جفجاف', status: 'published', created_at: iso(2000), body: 'مقال مختصر في أثر الدعاء، أنقله كما كتبته لخطبة الجمعة.' }
];

let verifications = [
  { id: 'v-1', title: 'تخريج حديث «من كنت مولاه فعلي مولاه»', scope: 'hadith', reviewer: 'الشيخ إبراهيم جفجاف', verdict: 'verified', summary: 'الحديث ثابت من طرق متعددة، والكلام في تصحيحه مفروغ منه عند أهل الصناعة.', verified_at: iso(1200), thread_id: 't-1001', status: 'published' },
  { id: 'v-2', title: 'نقل قول شيخ الإسلام في مسألة الصفات', scope: 'quote', reviewer: 'الشيخ إبراهيم جفجاف', verdict: 'verified_with_notes', summary: 'النقل صحيح بلفظه، ويُنبَّه أن السياق أوسع مما اقتُطع منه.', verified_at: iso(700), thread_id: 't-2001', status: 'published' },
  { id: 'v-3', title: 'ترجمة عبارة «ابن الله» في نص يوناني', scope: 'translation', reviewer: 'طالب علم', verdict: 'verified', summary: 'الترجمة المذكورة لا تُلزمنا، والنص نفسه لا يحتمل ما ادّعوه.', verified_at: iso(300), thread_id: 't-2002', status: 'published' }
];

const VIEWERS = {
  visitor: { signed_in: false, user_id: null, display_name: '', role: null, can_write: false, can_review: false },
  member: { signed_in: true, user_id: 'u-member', display_name: 'أبو عبد الله', role: null, can_write: true, can_review: false },
  mod: { signed_in: true, user_id: 'u-mod', display_name: 'الشيخ إبراهيم جفجاف', role: 'moderator', can_write: true, can_review: true },
  admin: { signed_in: true, user_id: 'u-admin', display_name: 'محمد سراج', role: 'admin', can_write: true, can_review: true }
};

function roleFrom(req) {
  const header = String(req.headers['x-forum-preview-role'] || '').toLowerCase();
  if (VIEWERS[header]) return header;
  const match = (req.headers.cookie || '').match(/forum_role=([a-z]+)/);
  return match && VIEWERS[match[1]] ? match[1] : 'visitor';
}

function threadView(row) {
  const count = posts.filter((post) => post.thread === row.id && post.status === 'published').length;
  return {
    id: row.id,
    category_id: row.category,
    title: row.title,
    author: row.author,
    status: row.status,
    pinned: row.pinned,
    locked: row.locked,
    replies: Math.max(0, count - 1),
    last_activity_at: row.last_activity_at,
    created_at: row.created_at
  };
}

function overview(role) {
  const published = threads.filter((row) => row.status === 'published');
  return {
    viewer: VIEWERS[role],
    groups: groups.map((group) => ({
      slug: group.slug,
      title: group.title,
      summary: group.summary,
      categories: categories.filter((category) => category.group === group.slug).map((category) => {
        const rows = published.filter((row) => row.category === category.slug);
        return {
          slug: category.slug,
          title: category.title,
          summary: category.summary,
          review_required: category.review_required,
          read_only: category.read_only,
          threads: rows.length,
          replies: rows.reduce((total, row) => total + Math.max(0, posts.filter((post) => post.thread === row.id && post.status === 'published').length - 1), 0),
          last_activity_at: rows.reduce((latest, row) => (!latest || row.last_activity_at > latest ? row.last_activity_at : latest), null)
        };
      })
    })),
    stats: { threads: published.length, replies: posts.filter((post) => post.status === 'published').length - published.length, names: 3 },
    latest: published.slice().sort((a, b) => String(b.last_activity_at).localeCompare(String(a.last_activity_at))).slice(0, 8).map(threadView)
  };
}

function categoryPage(slug, page) {
  const category = categories.find((row) => row.slug === slug);
  if (!category) return null;
  const rows = threads.filter((row) => row.category === slug && row.status === 'published');
  return {
    category: { slug: category.slug, title: category.title, summary: category.summary, review_required: category.review_required, read_only: category.read_only },
    page,
    page_size: 20,
    has_more: false,
    threads: rows.map(threadView)
  };
}

function threadPage(id, role) {
  const row = threads.find((item) => item.id === id);
  if (!row) return null;
  const viewer = VIEWERS[role];
  const visible = posts.filter((post) => post.thread === id).filter((post) => {
    if (post.status === 'published') return true;
    if (viewer.can_review) return true;
    return viewer.signed_in && post.author === viewer.display_name;
  });
  const category = categories.find((item) => item.slug === row.category);
  return {
    category: { slug: category.slug, title: category.title, review_required: category.review_required, read_only: category.read_only },
    thread: threadView(row),
    posts: visible.map((post) => ({
      id: post.id,
      author: post.author,
      body: post.body,
      status: post.status,
      mine: viewer.signed_in && post.author === viewer.display_name,
      created_at: post.created_at
    }))
  };
}

function queue(role) {
  const viewer = VIEWERS[role];
  if (!viewer.can_review) return null;
  return {
    viewer,
    threads: threads.filter((row) => row.status === 'pending').map((row) => ({
      id: row.id,
      title: row.title,
      author: row.author,
      category: (categories.find((item) => item.slug === row.category) || {}).title || '',
      created_at: row.created_at
    })),
    posts: posts.filter((post) => post.status === 'pending').map((post) => ({
      id: post.id,
      thread_id: post.thread,
      thread_title: (threads.find((item) => item.id === post.thread) || {}).title || '',
      author: post.author,
      body: post.body,
      created_at: post.created_at
    })),
    categories: categories.map((category) => ({ slug: category.slug, title: category.title, review_required: category.review_required, read_only: category.read_only })),
    verifications: verifications.map((row) => ({ ...row })),
    can_manage_settings: viewer.role === 'admin'
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

async function handleApi(req, res, url) {
  const role = roleFrom(req);
  const path = url.pathname.replace(/\/+$/, '');
  const method = req.method.toUpperCase();
  if (path === '/api/forum/overview') return sendJson(res, 200, overview(role));
  const categoryMatch = path.match(/^\/api\/forum\/category\/([a-z0-9-]+)$/);
  if (categoryMatch) {
    const page = categoryPage(categoryMatch[1], Number(url.searchParams.get('page') || 1));
    return page ? sendJson(res, 200, { ...page, viewer: VIEWERS[role] }) : sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
  }
  const threadMatch = path.match(/^\/api\/forum\/thread\/([^/]+)$/);
  if (threadMatch) {
    const page = threadPage(threadMatch[1], role);
    return page ? sendJson(res, 200, { ...page, viewer: VIEWERS[role] }) : sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
  }
  if (path === '/api/forum/threads' && method === 'POST') {
    const body = await readBody(req);
    if (!VIEWERS[role].signed_in) return sendJson(res, 401, { error: 'سجّل الدخول أولًا لتكتب في المنتدى.' });
    const category = categories.find((row) => row.slug === body.category);
    if (!category) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
    const status = category.review_required ? 'pending' : 'published';
    const id = 't-' + (Date.now() % 100000);
    threads.unshift({ id, category: category.slug, title: String(body.title || '').slice(0, 180), author: VIEWERS[role].display_name, status, pinned: false, locked: false, created_at: new Date().toISOString(), last_activity_at: new Date().toISOString() });
    posts.push({ id: 'p-' + id, thread: id, author: VIEWERS[role].display_name, status, created_at: new Date().toISOString(), body: String(body.body || '').slice(0, 8000) });
    return sendJson(res, 201, { thread_id: id, category: category.slug, status, review_required: category.review_required, message: status === 'pending' ? 'موضوعك في قائمة المراجعة، وسيظهر بعد اعتماد المشرف.' : 'نُشر موضوعك.' });
  }
  const replyMatch = path.match(/^\/api\/forum\/threads\/([^/]+)\/posts$/);
  if (replyMatch && method === 'POST') {
    const body = await readBody(req);
    if (!VIEWERS[role].signed_in) return sendJson(res, 401, { error: 'سجّل الدخول أولًا لتكتب في المنتدى.' });
    const thread = threads.find((row) => row.id === replyMatch[1]);
    if (!thread) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
    const category = categories.find((row) => row.slug === thread.category);
    const status = category.review_required ? 'pending' : 'published';
    const id = 'p-' + (Date.now() % 100000);
    posts.push({ id, thread: thread.id, author: VIEWERS[role].display_name, status, created_at: new Date().toISOString(), body: String(body.body || '').slice(0, 8000) });
    if (status === 'published') thread.last_activity_at = new Date().toISOString();
    return sendJson(res, 201, { post_id: id, status, message: status === 'pending' ? 'ردك في قائمة المراجعة، وسيظهر بعد اعتماد المشرف.' : 'نُشر ردك.' });
  }
  if (path === '/api/forum/profile' && method === 'POST') {
    const body = await readBody(req);
    const name = String(body.display_name || '').trim();
    if (name.length < 2 || name.includes('@')) return sendJson(res, 400, { error: 'اسم العرض من حرفين إلى ٦٠ حرفًا، وبلا بريد إلكتروني.' });
    VIEWERS[role].display_name = name;
    return sendJson(res, 200, { display_name: name });
  }
  if (path === '/api/forum/mod/queue') {
    const data = queue(role);
    return data ? sendJson(res, 200, data) : sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
  }
  if (path === '/api/forum/mod/settings' && method === 'GET') {
    const data = queue(role);
    if (!data) return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    return sendJson(res, 200, { viewer: data.viewer, categories: data.categories, can_manage_settings: data.can_manage_settings });
  }
  if (path === '/api/forum/mod/settings' && method === 'POST') {
    const viewer = VIEWERS[role];
    if (viewer.role !== 'admin') return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    const body = await readBody(req);
    const category = categories.find((row) => row.slug === body.category);
    if (!category) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
    if (typeof body.review_required === 'boolean') category.review_required = body.review_required;
    if (typeof body.read_only === 'boolean') category.read_only = body.read_only;
    return sendJson(res, 200, { category: category.slug, review_required: category.review_required, read_only: category.read_only });
  }
  if (path === '/api/forum/mod/review' && method === 'POST') {
    const viewer = VIEWERS[role];
    if (!viewer.can_review) return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    const body = await readBody(req);
    const status = body.decision === 'approve' ? 'published' : (body.decision === 'reject' ? 'rejected' : 'hidden');
    if (body.kind === 'thread') {
      const thread = threads.find((row) => row.id === body.id);
      if (!thread) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
      thread.status = status;
      if (status === 'published') {
        const first = posts.filter((post) => post.thread === thread.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0];
        if (first && first.status === 'pending') first.status = 'published';
        thread.last_activity_at = new Date().toISOString();
      }
    } else {
      const post = posts.find((row) => row.id === body.id);
      if (!post) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
      post.status = status;
    }
    return sendJson(res, 200, { kind: body.kind, id: body.id, status });
  }
  if (path === '/api/forum/mod/thread-state' && method === 'POST') {
    const viewer = VIEWERS[role];
    if (!viewer.can_review) return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    const body = await readBody(req);
    const thread = threads.find((row) => row.id === body.id);
    if (!thread) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
    if (typeof body.pinned === 'boolean') thread.pinned = body.pinned;
    if (typeof body.locked === 'boolean') thread.locked = body.locked;
    return sendJson(res, 200, { id: thread.id, pinned: thread.pinned, locked: thread.locked });
  }
  if (path === '/api/forum/verification' && method === 'GET') {
    return sendJson(res, 200, { viewer: VIEWERS[role], items: verifications.filter((row) => row.status === 'published' || VIEWERS[role].can_review).map((row) => ({ ...row })) });
  }
  if (path === '/api/forum/mod/verification' && method === 'POST') {
    if (!VIEWERS[role].can_review) return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    const body = await readBody(req);
    const item = {
      id: 'v-' + (Date.now() % 100000),
      title: String(body.title || '').slice(0, 180),
      scope: body.scope || 'other',
      reviewer: VIEWERS[role].display_name,
      verdict: body.verdict || 'verified',
      summary: String(body.summary || '').slice(0, 1200),
      verified_at: new Date().toISOString(),
      thread_id: null,
      status: 'published'
    };
    verifications.unshift(item);
    return sendJson(res, 201, { item });
  }
  if (path === '/api/forum/mod/verification-state' && method === 'POST') {
    if (!VIEWERS[role].can_review) return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    const body = await readBody(req);
    const item = verifications.find((row) => row.id === body.id);
    if (!item) return sendJson(res, 404, { error: 'الموضوع أو القسم غير موجود.' });
    item.status = body.status === 'hidden' ? 'hidden' : 'published';
    return sendJson(res, 200, { id: item.id, status: item.status });
  }
  if (path === '/api/forum/mod/roles' && method === 'POST') {
    const viewer = VIEWERS[role];
    if (viewer.role !== 'admin') return sendJson(res, 403, { error: 'هذا الإجراء للمشرفين فقط.' });
    const body = await readBody(req);
    return sendJson(res, 200, { email: body.email, role: body.role });
  }
  return sendJson(res, 404, { error: 'المسار غير موجود.' });
}

const PREVIEW_BAR = (role) => `
<div class="forum-preview-bar" role="region" aria-label="معاينة محلية">
  <span>معاينة محلية (بيانات تجريبية):</span>
  ${[['visitor', 'زائر'], ['member', 'عضو'], ['mod', 'مشرف'], ['admin', 'مدير']]
    .map(([key, label]) => `<a href="?role=${key}" aria-current="${role === key}">${label}</a>`)
    .join('')}
</div>
<script>
/* معاينة فقط: الدور يُمرَّر في ترويسة الطلب بدل كوكي، لأن صفحات المنتدى تستدعي fetch بلا كوكيز. */
(function () {
  var role = ${JSON.stringify('__ROLE__')};
  var original = window.fetch;
  window.fetch = function (input, init) {
    var options = init || {};
    var headers = new Headers(options.headers || {});
    headers.set('x-forum-preview-role', role);
    options.headers = headers;
    return original(input, options);
  };
})();
</script>`;

async function handleStatic(req, res, url) {
  let path = decodeURIComponent(url.pathname);
  if (path === '/' || path.endsWith('/')) path += 'index.html';
  const filePath = join(root, path);
  if (!filePath.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
  const info = await stat(filePath).catch(() => null);
  if (!info || !info.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
  const type = TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
  if (type.startsWith('text/html')) {
    const role = url.searchParams.get('role') || roleFrom(req);
    let html = (await readFile(filePath, 'utf8')).replace(/(<body[^>]*>)/, '$1' + PREVIEW_BAR(role).replace('__ROLE__', role));
    if (url.searchParams.get('menu') === '1') {
      html = html.replace('</body>', '<script>window.addEventListener("load",function(){setTimeout(function(){var b=document.getElementById("forumMenuButton");if(b)b.click();},600);});</script></body>');
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      ...(url.searchParams.get('role') ? { 'Set-Cookie': 'forum_role=' + role + '; Path=/; SameSite=Lax' } : {})
    });
    res.end(html);
    return;
  }
  const body = await readFile(filePath);
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:' + port);
  try {
    if (url.pathname.startsWith('/api/forum/')) return await handleApi(req, res, url);
    return await handleStatic(req, res, url);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('preview error: ' + error.message);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('منتدى الحوار — معاينة محلية على http://127.0.0.1:' + port + '/v3/forum.html');
});
