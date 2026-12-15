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
  audit: () => get('/api/admin/audit'),
  agentCenter: () => get('/api/admin/agent-center'),
  async diagnosticTicket(kind){
    const access=await token();
    const response=await fetch(base+'/api/admin/agent-center?diagnostic=1',{method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({kind,confirm:true})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.delivery!=='manual_import_required'||typeof data.ticket?.payload!=='string'||!/^[a-f0-9]{64}$/.test(data.ticket?.signature||''))throw Error('لم يتأكد إصدار طلب الفحص.');
    return data.ticket;
  },
  chat: agent => get('/api/admin/agent-chat?agent='+encodeURIComponent(agent)),
  async clearChat(agent){
    const access=await token();
    const res=await fetch(base+'/api/admin/agent-chat?agent='+encodeURIComponent(agent),{method:'DELETE',credentials:'omit',headers:{Authorization:'Bearer '+access}});
    const data=await res.json().catch(()=>({}));
    if(!res.ok||data.cleared!==true)throw Error('لم يتأكد مسح المحادثة.');
    return data;
  },
  async saveChat(agent,input){
    const access=await token();
    const response=await fetch(base+'/api/admin/agent-chat?agent='+encodeURIComponent(agent),{method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(input)});
    const data=await response.json().catch(()=>({}));
    // Any delivery state is a successful save: delivered, delivery_failed or not_connected all
    // mean the message is stored. Only the echoed message id proves this save is the one we sent.
    if(!response.ok||data.message?.id!==input.id)throw Error(data.error||'لم يتأكد الحفظ.');
    return data;
  },
  taskDetail: id => get('/api/admin/agent-center?task='+encodeURIComponent(id)),
  async proposeTask(input){
    const access=await token();
    const response=await fetch(base+'/api/admin/agent-center',{method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(input)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.status!=='PROPOSED'||data.tainted!==true||data.approved!==false)throw Error(data.error||'لم يتأكد تسجيل الطلب؛ راجع السجل قبل المحاولة مجددًا.');
    return data;
  }
};
