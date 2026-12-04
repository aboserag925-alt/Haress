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

// Sign in on the Worker: it resolves a username to the account, checks the password with Supabase
// and returns only a session. The account's email address never reaches the browser.
export async function signInSession(username, password) {
  const raw = String(username || '').trim();
  if (raw.includes('@')) return window.ahlAuth.signIn(raw, password);
  const response = await fetch(base + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: raw, password })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error((data && data.error) || 'اسم المستخدم أو كلمة المرور غير صحيحة.');
  return window.ahlAuth.setSession(data.access_token, data.refresh_token);
}

export const endpoints = {
  session: () => get('/api/admin/session'),
  stats: (days) => get('/api/admin/stats?days=' + (days || 14)),
  supervisors: () => get('/api/admin/supervisors'),
  audit: () => get('/api/admin/audit')
};
