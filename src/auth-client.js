import { createClient } from '@supabase/supabase-js';
import { AUTH_STORAGE_KEY, clearSessionUrl, createSessionStorageAdapter, migrateLegacySession, safeRedirectTarget } from './auth-security.js';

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

// Sessions used to sit in localStorage, where any script on any page of the domain could read one
// and keep refreshing it off-site. Move that copy into this tab and delete it before the client
// starts, so an old session survives the change but a persistent token does not.
migrateLegacySession(window, AUTH_STORAGE_KEY);
const authStorage = createSessionStorageAdapter(window, AUTH_STORAGE_KEY);

const client = configured
  ? createClient(config.url, config.anonKey, {
    global: {
      headers: { 'Accept-Charset': 'utf-8' }
    },
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // PKCE: the browser proves it started the sign-in, so a code in a URL is useless without
        // the verifier this tab holds, and the session never travels in a URL fragment.
        flowType: 'pkce',
        storageKey: AUTH_STORAGE_KEY,
        storage: authStorage
      }
    })
  : null;

// Every redirect that can carry a session goes through the allowlist: this site's origin, plus
// any extra origin the site configuration names.
function redirectTarget(value) {
  return safeRedirectTarget(value, window.location.origin, config.allowedRedirectOrigins);
}

function requireClient() {
  if (!client) {
    throw new Error('إعداد Supabase غير مكتمل. أضف رابط المشروع والمفتاح العام.');
  }
  return client;
}

/* The health probe answers one question: is the auth service reachable right now? It does not
   answer whether the project is configured, and a failed probe does not stop sign-in from
   working. So the probe never gates the auth subscription, and it always ends. */
const PROBE_TIMEOUT_MS = 8000;
let subscribed = false;
let lastListener = null;

function subscribe(onStateChange) {
  if (typeof onStateChange === 'function') lastListener = onStateChange;
  if (subscribed || !client) return;
  subscribed = true;
  client.auth.onAuthStateChange(function (event, session) {
    // الجلسة تُقرأ أولًا من العنوان، وبعدها لا يبقى الرمز في شريط العنوان ولا في السجل.
    if (session) clearSessionUrl(window);
    if (!lastListener) return;
    lastListener({
      configured: true,
      user: session ? session.user : null,
      event: event
    });
  });
}

function probe() {
  if (!client) return Promise.resolve(false);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(function () { controller.abort(); }, PROBE_TIMEOUT_MS) : null;
  return fetch(new URL('/auth/v1/health', config.url).toString(), {
    method: 'GET',
    headers: { apikey: config.anonKey },
    signal: controller ? controller.signal : undefined
  }).then(function (response) {
    if (timer) clearTimeout(timer);
    return response.ok;
  }).catch(function () {
    if (timer) clearTimeout(timer);
    return false;
  });
}

window.ahlAuth = {
  configured,
  probe: probe,
  clearSessionUrl: function () { return clearSessionUrl(window); },
  init: function (onStateChange) {
    if (!client) {
      onStateChange({ configured: false, user: null, event: 'UNCONFIGURED' });
      return;
    }
    subscribe(onStateChange);
    probe().then(function (reachable) {
      // The account itself still works; only the reachability check failed, so say that.
      if (!reachable) onStateChange({ configured: true, user: null, event: 'SERVICE_CHECK_FAILED', serviceCheckFailed: true });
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
    const emailRedirectTo = redirectTarget(new URL('/v3/', window.location.origin).toString());
    const options = { emailRedirectTo: emailRedirectTo };
    if (captchaToken) options.captchaToken = captchaToken;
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
    const emailRedirectTo = redirectTarget(new URL('/v3/delete-account', window.location.origin).toString());
    return requireClient().auth.signInWithOtp({
      email, options: { shouldCreateUser: false, emailRedirectTo, captchaToken }
    });
  },
  verifyDeletionEmailCode: function (email, token) {
    return requireClient().auth.verifyOtp({ email, token, type: 'email' });
  },
  requestPasswordReset: function (email, captchaToken) {
    const redirectTo = redirectTarget(new URL(window.location.pathname, window.location.origin).toString());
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
    var target = redirectTarget(redirectTo || new URL('/v3/', window.location.origin).toString());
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
