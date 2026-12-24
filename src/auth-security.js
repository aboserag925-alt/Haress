/**
 * Session hardening for the browser auth client.
 *
 * Two rules live here, and neither needs a server round-trip:
 *
 * 1. A link that carries a session (or a recovery code) may only point back at this site's own
 *    origin. Before this, any caller could hand signInWithProvider an outside address and Supabase
 *    would send the session there.
 * 2. The session lives in this tab's storage, never in localStorage. A script injected into one
 *    page can still read a token while that tab is open, but it cannot lift a token that survives
 *    the tab, and nothing is left behind for the next page.
 *
 * The previous localStorage session is moved across once, on the first load after the change, so
 * the fix does not sign anyone out.
 */

export const AUTH_STORAGE_KEY = 'ahl-athar-auth';
export const DEFAULT_REDIRECT_PATH = '/v3/';

function originOf(value) {
  try {
    const parsed = new URL(value);
    return parsed.origin === 'null' ? '' : parsed.origin;
  } catch {
    return '';
  }
}

/** Origins a session-bearing redirect may land on: this site, plus anything explicitly configured. */
export function allowedOrigins(currentOrigin, extra) {
  const list = [];
  const own = originOf(currentOrigin);
  if (own) list.push(own);
  if (Array.isArray(extra)) {
    for (const item of extra) {
      const origin = originOf(item);
      if (origin && list.indexOf(origin) === -1) list.push(origin);
    }
  }
  return list;
}

function parseTarget(target, currentOrigin) {
  if (typeof target !== 'string' || target.trim() === '') return null;
  let parsed;
  try {
    parsed = new URL(target, currentOrigin);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  const local = parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !local) return null;
  return parsed;
}

export function isAllowedRedirect(target, currentOrigin, extra) {
  const parsed = parseTarget(target, currentOrigin);
  if (!parsed) return false;
  return allowedOrigins(currentOrigin, extra).indexOf(parsed.origin) !== -1;
}

/** The redirect to actually hand Supabase: the asked-for one when it is allowed, the site root otherwise. */
export function safeRedirectTarget(target, currentOrigin, extra) {
  let fallback;
  try {
    fallback = new URL(DEFAULT_REDIRECT_PATH, currentOrigin).toString();
  } catch {
    fallback = DEFAULT_REDIRECT_PATH;
  }
  const parsed = parseTarget(target, currentOrigin);
  if (!parsed) return fallback;
  if (allowedOrigins(currentOrigin, extra).indexOf(parsed.origin) === -1) return fallback;
  return parsed.toString();
}

/**
 * A storage adapter for supabase-js backed by this tab's sessionStorage, with an in-memory
 * fallback for browsers that block storage entirely (private mode, blocked cookies).
 */
export function createSessionStorageAdapter(win, key = AUTH_STORAGE_KEY) {
  const memory = new Map();
  let backing = null;
  try {
    const probe = '__ahl_auth_probe__';
    win.sessionStorage.setItem(probe, '1');
    win.sessionStorage.removeItem(probe);
    backing = win.sessionStorage;
  } catch {
    backing = null;
  }
  void key;
  return {
    getItem(name) {
      try {
        if (backing) return backing.getItem(name);
      } catch { /* fall through to memory */ }
      return memory.has(name) ? memory.get(name) : null;
    },
    setItem(name, value) {
      try {
        if (backing) { backing.setItem(name, value); return; }
      } catch { /* fall through to memory */ }
      memory.set(name, String(value));
    },
    removeItem(name) {
      try {
        if (backing) backing.removeItem(name);
      } catch { /* the value is not there either way */ }
      memory.delete(name);
    }
  };
}

/**
 * Move a session out of localStorage and delete every auth key left there.
 * Returns the list of keys that were cleared, so a test (and the console) can see it happened.
 */
export function migrateLegacySession(win, key = AUTH_STORAGE_KEY) {
  const cleared = [];
  let legacy = null;
  try {
    legacy = win.localStorage;
  } catch {
    return cleared;
  }
  if (!legacy) return cleared;
  try {
    const keys = [];
    for (let index = 0; index < legacy.length; index += 1) {
      const name = legacy.key(index);
      if (name && name.indexOf(key) === 0) keys.push(name);
    }
    if (!keys.length) return cleared;
    const main = legacy.getItem(key);
    if (main != null) {
      try {
        if (win.sessionStorage && win.sessionStorage.getItem(key) == null) {
          win.sessionStorage.setItem(key, main);
        }
      } catch { /* storage blocked: the old copy still goes */ }
    }
    for (const name of keys) {
      try { legacy.removeItem(name); cleared.push(name); } catch { /* already gone */ }
    }
  } catch {
    return cleared;
  }
  return cleared;
}

/**
 * A session can arrive in the address bar: implicit-flow tokens in the hash, or a PKCE `code`
 * plus `state` in the query. Once the client has read the session, the address bar and the
 * browser history should not keep a copy. Only the auth keys are removed, so unrelated
 * parameters (?mode=app, ?book=, ?c=) survive.
 */
export const AUTH_URL_KEYS = [
  'access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type',
  'provider_token', 'provider_refresh_token', 'code', 'state', 'type',
  'error', 'error_code', 'error_description'
];

/** Strip session parameters from location.hash and location.search, in place. */
export function clearSessionUrl(win) {
  const historyApi = win.history;
  if (!historyApi || typeof historyApi.replaceState !== 'function') return false;
  let url;
  try {
    url = new URL(win.location.href);
  } catch {
    return false;
  }
  let changed = false;
  if (url.hash && url.hash.length > 1) {
    const hash = new URLSearchParams(url.hash.slice(1));
    for (const key of AUTH_URL_KEYS) {
      if (hash.has(key)) { hash.delete(key); changed = true; }
    }
    const rest = hash.toString();
    url.hash = rest ? '#' + rest : '';
  }
  for (const key of AUTH_URL_KEYS) {
    if (url.searchParams.has(key)) { url.searchParams.delete(key); changed = true; }
  }
  if (changed) historyApi.replaceState(historyApi.state, '', url.pathname + url.search + url.hash);
  return changed;
}
