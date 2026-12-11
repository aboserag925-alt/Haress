# Auth CAPTCHA rollout (test first)

This development-only change migrates email/password sign-in, sign-up and password recovery to Supabase Auth native Cloudflare Turnstile verification. It does not enable CAPTCHA by itself.

## Mandatory configuration in haress-test

1. In Supabase **haress-test** → Authentication → Security and Protection / Bot and Abuse Protection, enable CAPTCHA with **Cloudflare Turnstile**, and set the **secret key** through the protected dashboard. Never commit the secret.
2. Set `AHL_TURNSTILE_SITE_KEY` through the test frontend configuration to the **matching public site key**; allowlist the test frontend domain in Cloudflare Turnstile.
3. Use the test Supabase URL and **publishable** key only; never include a service-role key in the browser.
4. **Do not enable on production until** existing account logins, registration, password recovery and the admin interface pass end-to-end tests on the test host.

## Architecture and compatibility

- `src/auth-client.js` forwards the single-use token to Supabase JS using `options.captchaToken`; this includes `signInWithPassword`, `signUp` and `resetPasswordForEmail`.
- `src/worker/auth-gate.js` is a backwards-compatible endpoint: it passes the token to Supabase Auth as `gotrue_meta_security.captcha_token`. It MUST NOT consume the token through Cloudflare siteverify.
- **The Worker is not the CAPTCHA security boundary.** Direct Supabase Auth endpoints are public, so only a correctly enabled Supabase CAPTCHA configuration can reject bypass attempts.
- Leave existing question/suggestion Turnstile verification unchanged. OAuth/social provider sign-in is a different flow; verify independently.
- Existing `admin_users` membership verification, server admin session checks, and Supabase RLS must stay intact.

## Required test matrix — haress-test only

1. Direct Supabase email login, sign-up and password recovery with no CAPTCHA token must fail due to CAPTCHA (not merely invalid credentials).
2. Expired, replayed and invalid CAPTCHA tokens must fail; a fresh valid token must work.
3. Existing test member and test administrator logins must work with a fresh challenge.
4. Password recovery request and retry, the recovery-link callback, and updating the password must work.
5. The compatibility Worker routes must forward the token only once and preserve safe error messages.
6. Google and other configured OAuth flows must still work; they are not covered by the email/password CAPTCHA alone.
7. Test on phone and desktop; check browser cache/PWA update and RTL layout.
8. Ensure unauthenticated visitors cannot write posts or alter admin data and that `admin_users` and RLS remain enforced.

## Repeatable read-only bypass probe

On the development laptop, set the **test project's publishable key only** in the ephemeral environment variable `HARESS_TEST_SUPABASE_PUBLISHABLE_KEY` (never save it to Git). Run `node scripts/ops/check-test-auth-captcha.mjs`. The script is hard-locked to `bevyztwoijjzfngutnys`, attempts two dummy password logins without a valid CAPTCHA, and fails unless Supabase responds with an explicit CAPTCHA error for both. It never creates accounts, changes passwords, or prints the key. This negative test does **not** replace a successful real-browser login/signup/recovery test with a fresh CAPTCHA token.

## Rollout / rollback

Never merge or deploy solely because local mocks pass. Confirm test project dashboard CAPTCHA is enabled and execute real end-to-end tests first. Roll back the frontend/Worker release without disabling Supabase CAPTCHA until compatible login routes are restored; changing the CAPTCHA toggle in production is a separate high-impact decision requiring approval.
