import { createClient } from '@supabase/supabase-js';

const config = window.AHL_SUPABASE_CONFIG || {};
let projectUrl = null;
try {
  projectUrl = new URL(config.url);
} catch {
  projectUrl = null;
}
const isLocalUrl = projectUrl &&
  projectUrl.protocol === 'http:' &&
  ['localhost', '127.0.0.1'].includes(projectUrl.hostname);
const isSecureUrl = projectUrl &&
  (projectUrl.protocol === 'https:' || isLocalUrl);
const configured = Boolean(isSecureUrl && config.anonKey);
const client = configured
  ? createClient(config.url, config.anonKey, {
    global: {
      headers: { 'Accept-Charset': 'utf-8' }
    },
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'ahl-athar-auth'
      }
    })
  : null;

function requireClient() {
  if (!client) {
    throw new Error('إعداد Supabase غير مكتمل. أضف رابط المشروع والمفتاح العام.');
  }
  return client;
}

async function gatedRequest(kind, email, password, turnstileToken) {
  requireClient();
  let response;
  try {
    response = await fetch('/api/auth/' + kind, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', apikey: config.anonKey },
      body: JSON.stringify({ email: email, password: password, turnstileToken: turnstileToken || '' })
    });
  } catch {
    return { data: null, error: new Error('تعذر الاتصال بالخادم. تحقق من الاتصال وحاول مجددًا.') };
  }
  let payload = null;
  try { payload = JSON.parse(await response.text()); } catch { payload = null; }
  if (!response.ok) {
    return { data: null, error: new Error((payload && payload.error) || 'تعذر إكمال الطلب. حاول مرة أخرى.') };
  }
  return { data: payload || {}, error: null };
}

window.ahlAuth = {
  configured,
  init: function (onStateChange) {
    if (!client) {
      onStateChange({ configured: false, user: null, event: 'UNCONFIGURED' });
      return;
    }
    fetch(new URL('/auth/v1/health', config.url).toString(), {
      method: 'GET',
      headers: { apikey: config.anonKey }
    }).then(function (response) {
      if (!response.ok) throw new Error('Supabase Auth unavailable');
      client.auth.onAuthStateChange(function (event, session) {
        onStateChange({
          configured: true,
          user: session ? session.user : null,
          event: event
        });
      });
    }).catch(function () {
      onStateChange({ configured: false, user: null, event: 'CONFIG_ERROR' });
    });
  },
  signIn: function (email, password) {
    return requireClient().auth.signInWithPassword({ email: email, password: password });
  },
  signUp: function (email, password, captchaToken) {
    const options = captchaToken ? { captchaToken: captchaToken } : undefined;
    return requireClient().auth.signUp({ email: email, password: password, options: options });
  },
  // Sign-in and sign-up through the Worker, which verifies the Cloudflare Turnstile token on the
  // server before anything reaches Supabase. Results keep the supabase-js shape ({data,error}).
  signInGated: async function (email, password, turnstileToken) {
    const answer = await gatedRequest('login', email, password, turnstileToken);
    if (answer.error) return { data: { user: null, session: null }, error: answer.error };
    const set = await requireClient().auth.setSession({
      access_token: answer.data.access_token,
      refresh_token: answer.data.refresh_token
    });
    return set;
  },
  signUpGated: async function (email, password, turnstileToken) {
    const answer = await gatedRequest('signup', email, password, turnstileToken);
    if (answer.error) return { data: { user: null, session: null }, error: answer.error };
    const data = answer.data || {};
    if (data.access_token && data.refresh_token) {
      await requireClient().auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
      return { data: { user: data.user || null, session: data }, error: null };
    }
    return { data: { user: data.user || data, session: null }, error: null };
  },
  getAccessToken: async function () {
    const result = await requireClient().auth.getSession();
    if (result.error) throw result.error;
    return result.data.session ? result.data.session.access_token : null;
  },
  requestPasswordReset: function (email) {
    const redirectTo = new URL(window.location.pathname, window.location.origin).toString();
    return requireClient().auth.resetPasswordForEmail(email, { redirectTo: redirectTo });
  },
  updatePassword: function (password) {
    return requireClient().auth.updateUser({ password: password });
  },
  // Sign in with a Supabase auth provider (X/Twitter today). The provider itself is enabled in
  // the Supabase dashboard, so a button is only shown when the site is told it exists; the call
  // stays harmless otherwise. Supabase sends the browser back to redirectTo with the session in
  // the URL, and init() above already picks that up.
  signInWithProvider: function (provider, redirectTo) {
    var target = redirectTo || new URL('/v3/', window.location.origin).toString();
    return requireClient().auth.signInWithOAuth({
      provider: provider,
      options: { redirectTo: target }
    });
  },
  signOut: function () {
    return requireClient().auth.signOut();
  },
  loadUserData: async function (userId) {
    const result = await requireClient()
      .from('user_data')
      .select('data, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data;
  },
  saveUserData: async function (userId, data) {
    const result = await requireClient()
      .from('user_data')
      .upsert(
        { user_id: userId, data: data, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      );
    if (result.error) throw result.error;
  }
};
