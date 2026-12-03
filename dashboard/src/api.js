// كل نداء يمر بالبوابة نفسها: رمز الجلسة في الترويسة، والخدمة ترد 403 لغير المشرفين.
const base = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');

async function token() {
  if (!window.ahlAuth || !window.ahlAuth.getAccessToken) throw new Error('انتهت جلسة الدخول.');
  const value = await window.ahlAuth.getAccessToken();
  if (!value) throw new Error('انتهت جلسة الدخول. سجّل الدخول مجددًا.');
  return value;
}

export async function get(path) {
  const access = await token();
  const headers = { Authorization: 'Bearer ' + access };
  const cfg = window.AHL_SUPABASE_CONFIG;
  if (cfg && cfg.anonKey) headers.apikey = cfg.anonKey;
  const response = await fetch(base + path, { headers, credentials: 'omit' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data && data.error) || 'تعذر تنفيذ الطلب');
  return data;
}

export async function lookup(username) {
  const raw = String(username || '').trim();
  if (raw.includes('@')) return raw;
  const response = await fetch(base + '/api/admin/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: raw })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.email) throw new Error('لا يوجد اسم دخول بهذا الاسم. استخدم بريدك الإلكتروني.');
  return data.email;
}

export const endpoints = {
  session: () => get('/api/admin/session'),
  stats: (days) => get('/api/admin/stats?days=' + (days || 14)),
  supervisors: () => get('/api/admin/supervisors'),
  audit: () => get('/api/admin/audit')
};
