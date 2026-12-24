/* حماية الجلسة في المتصفح: قائمة مسموحة للرجوع، وتخزين تبقى فيه الجلسة لهذا التبويب وحده.
   الاختبارات هنا تقرأ الوحدتين كما هما: الوحدة النقية تُستدعى، والعميل يُقرأ نصًّا للتأكد من إعداده. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUTH_STORAGE_KEY,
  clearSessionUrl,
  createSessionStorageAdapter,
  isAllowedRedirect,
  migrateLegacySession,
  safeRedirectTarget
} from './auth-security.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(here, 'auth-client.js'), 'utf8');
const membersSource = fs.readFileSync(path.join(here, '..', 'app', 'v3', 'members.js'), 'utf8');

function memoryStore() {
  const data = new Map();
  return {
    get length() { return data.size; },
    key(index) { return Array.from(data.keys())[index] ?? null; },
    getItem(name) { return data.has(name) ? data.get(name) : null; },
    setItem(name, value) { data.set(name, String(value)); },
    removeItem(name) { data.delete(name); }
  };
}

function fakeWindow(options = {}) {
  return {
    localStorage: options.localStorage || memoryStore(),
    sessionStorage: options.sessionStorage || memoryStore()
  };
}

test('a redirect may only land on this site or an explicitly configured origin', () => {
  const origin = 'https://horrass96.com';
  assert.equal(safeRedirectTarget('/v3/account', origin), 'https://horrass96.com/v3/account');
  assert.equal(safeRedirectTarget('https://horrass96.com/v3/library', origin), 'https://horrass96.com/v3/library');
  assert.equal(isAllowedRedirect('https://evil.example/v3/', origin), false);
  assert.equal(safeRedirectTarget('https://evil.example/steal', origin), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget('//evil.example/steal', origin), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget('javascript:alert(1)', origin), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget('http://horrass96.com/v3/', origin), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget('', origin), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget(null, origin), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget('https://user:pass@horrass96.com/v3/', origin), 'https://horrass96.com/v3/');
});

test('a configured extra origin is allowed and localhost stays usable for development', () => {
  assert.equal(
    safeRedirectTarget('https://play.horrass96.com/v3/', 'https://horrass96.com', ['https://play.horrass96.com']),
    'https://play.horrass96.com/v3/'
  );
  assert.equal(safeRedirectTarget('https://play.horrass96.com/v3/', 'https://horrass96.com'), 'https://horrass96.com/v3/');
  assert.equal(safeRedirectTarget('/v3/', 'http://localhost:8788'), 'http://localhost:8788/v3/');
  assert.equal(safeRedirectTarget('https://elsewhere.example/', 'http://localhost:8788'), 'http://localhost:8788/v3/');
});

test('the session store never touches localStorage, and falls back to memory when storage is blocked', () => {
  const win = fakeWindow();
  const store = createSessionStorageAdapter(win, AUTH_STORAGE_KEY);
  store.setItem(AUTH_STORAGE_KEY, 'session-value');
  assert.equal(win.sessionStorage.getItem(AUTH_STORAGE_KEY), 'session-value');
  assert.equal(win.localStorage.length, 0, 'nothing is written to localStorage');
  assert.equal(store.getItem(AUTH_STORAGE_KEY), 'session-value');
  store.removeItem(AUTH_STORAGE_KEY);
  assert.equal(store.getItem(AUTH_STORAGE_KEY), null);

  const blocked = {
    get localStorage() { return memoryStore(); },
    get sessionStorage() { throw new Error('blocked'); }
  };
  const memoryOnly = createSessionStorageAdapter(blocked, AUTH_STORAGE_KEY);
  memoryOnly.setItem(AUTH_STORAGE_KEY, 'kept-in-memory');
  assert.equal(memoryOnly.getItem(AUTH_STORAGE_KEY), 'kept-in-memory');
  memoryOnly.removeItem(AUTH_STORAGE_KEY);
  assert.equal(memoryOnly.getItem(AUTH_STORAGE_KEY), null);
});

test('an existing localStorage session is moved into the tab and deleted from localStorage', () => {
  const win = fakeWindow();
  win.localStorage.setItem(AUTH_STORAGE_KEY, '{"access_token":"a","refresh_token":"r"}');
  win.localStorage.setItem(AUTH_STORAGE_KEY + '-code-verifier', 'verifier');
  const cleared = migrateLegacySession(win, AUTH_STORAGE_KEY);
  assert.deepEqual(cleared.sort(), [AUTH_STORAGE_KEY, AUTH_STORAGE_KEY + '-code-verifier'].sort());
  assert.equal(win.sessionStorage.getItem(AUTH_STORAGE_KEY), '{"access_token":"a","refresh_token":"r"}');
  assert.equal(win.localStorage.length, 0);
  assert.deepEqual(migrateLegacySession(win, AUTH_STORAGE_KEY), []);
});

test('the auth client asks Supabase for PKCE and a per-tab store, not the localStorage default', () => {
  assert.match(clientSource, /flowType: 'pkce'/);
  assert.match(clientSource, /storage: authStorage/);
  assert.match(clientSource, /storageKey: AUTH_STORAGE_KEY/);
  assert.match(clientSource, /migrateLegacySession\(window, AUTH_STORAGE_KEY\)/);
  assert.doesNotMatch(clientSource, /localStorage\.(?:getItem|setItem)\(/, 'the client must not read or write localStorage itself');
});

test('every session-bearing redirect goes through the allowlist helper', () => {
  assert.match(clientSource, /function redirectTarget\(value\) \{\s*return safeRedirectTarget\(value, window\.location\.origin, config\.allowedRedirectOrigins\);/);
  assert.match(clientSource, /const emailRedirectTo = redirectTarget\(new URL\('\/v3\/delete-account', window\.location\.origin\)\.toString\(\)\);/);
  assert.match(clientSource, /const redirectTo = redirectTarget\(new URL\(window\.location\.pathname, window\.location\.origin\)\.toString\(\)\);/);
  assert.match(clientSource, /var target = redirectTarget\(redirectTo \|\| new URL\('\/v3\/', window\.location\.origin\)\.toString\(\)\);/);
  assert.match(clientSource, /auth\.signInWithOAuth\(\{\s*provider: provider,\s*options: \{ redirectTo: target \}/);
});

test('the members badge looks for the session in the tab store as well', () => {
  assert.match(membersSource, /stores\.push\(window\.sessionStorage\)/);
  assert.match(membersSource, /stores\.push\(window\.localStorage\)/);
});

test('clearSessionUrl strips session keys from hash and query but keeps the rest', () => {
  const win = fakeWindow();
  win.location = { href: 'https://horrass96.com/v3/?mode=app&code=abc&state=xyz#access_token=a&refresh_token=r&type=recovery' };
  win.history = { state: null, calls: [], replaceState(state, title, url) { this.calls.push(url); } };
  assert.equal(clearSessionUrl(win), true);
  assert.equal(win.history.calls.length, 1);
  assert.equal(win.history.calls[0], '/v3/?mode=app');
});

test('clearSessionUrl leaves an unrelated address alone', () => {
  const win = fakeWindow();
  win.location = { href: 'https://horrass96.com/v3/?book=1&c=2#booksHeading' };
  win.history = { state: null, calls: [], replaceState(state, title, url) { this.calls.push(url); } };
  assert.equal(clearSessionUrl(win), false);
  assert.equal(win.history.calls.length, 0);
});

test('the client clears the address after the session resolves and sends a return address on sign-up', () => {
  assert.match(clientSource, /if \(session\) clearSessionUrl\(window\);/);
  assert.match(clientSource, /const emailRedirectTo = redirectTarget\(new URL\('\/v3\/', window\.location\.origin\)\.toString\(\)\);/);
  assert.match(clientSource, /options = \{ emailRedirectTo: emailRedirectTo \}/);
});
