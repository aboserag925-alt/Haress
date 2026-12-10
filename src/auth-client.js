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
  signIn: function (email, password, captchaToken) {
    const options = captchaToken ? { captchaToken: captchaToken } : undefined;
    return requireClient().auth.signInWithPassword({ email: email, password: password, options: options });
  },
  // A session minted by the Worker's admin sign-in route: the username is resolved and the password
  // checked on the server, and the browser receives only the session, never the account's email.
  setSession: function (accessToken, refreshToken) {
    return requireClient().auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  },
  signUp: function (email, password, captchaToken) {
    const options = captchaToken ? { captchaToken: captchaToken } : undefined;
    return requireClient().auth.signUp({ email: email, password: password, options: options });
  },
  // Compatibility aliases for callers migrated from the Worker gate.
  // The Auth server, rather than the public Worker route, validates CAPTCHA.
  signInGated: function (email, password, captchaToken) {
    return this.signIn(email, password, captchaToken);
  },
  signUpGated: function (email, password, captchaToken) {
    return this.signUp(email, password, captchaToken);
  },
  getAccessToken: async function () {
    const result = await requireClient().auth.getSession();
    if (result.error) throw result.error;
    return result.data.session ? result.data.session.access_token : null;
  },
  requestDeletionVerification: function (email, captchaToken) {
    if (!captchaToken) throw new Error('Verification token required');
    const emailRedirectTo = new URL('/v3/delete-account', window.location.origin).toString();
    return requireClient().auth.signInWithOtp({
      email, options: { shouldCreateUser: false, emailRedirectTo, captchaToken }
    });
  },
  verifyDeletionEmailCode: function (email, token) {
    return requireClient().auth.verifyOtp({ email, token, type: 'email' });
  },
  requestPasswordReset: function (email, captchaToken) {
    const redirectTo = new URL(window.location.pathname, window.location.origin).toString();
    return requireClient().auth.resetPasswordForEmail(email, { redirectTo: redirectTo, ...(captchaToken ? { captchaToken: captchaToken } : {}) });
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
    // This device only: the library default also ends the sessions on every other device.
    return requireClient().auth.signOut({ scope: 'local' });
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
