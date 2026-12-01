# PayTabs subscription payments: design (nothing live)

Status: code is in `src/worker/paytabs.js`, disabled by default. No PayTabs account, keys, or calls exist. Manual InstaPay / Vodafone Cash path is unchanged. Prices are not approved, so checkout refuses to start.

## Secrets (names only, set by the owner in the Cloudflare worker secrets, never in the repo)
- `PAYTABS_PROFILE_ID`, `PAYTABS_SERVER_KEY`, `PAYTABS_REGION` (`egypt`), `PAYTABS_ENABLED` (`true` to switch on).

## Flow
1. Signed-in subscriber taps a plan. Browser calls `POST /api/pay/paytabs/checkout` with `{plan}` only. Amount and currency come from the server plan table, never from the browser.
2. Worker calls PayTabs `POST {region host}/payment/request` (hosted payment page, authorization = server key) and returns `redirect_url`. The card is entered on PayTabs, so the site never sees card data.
3. PayTabs sends a server-to-server callback to `POST /api/pay/paytabs/webhook`. The worker checks header `Signature` = HMAC-SHA256 of the raw body with the server key (PayTabs doc: support.paytabs.com article 60000718961). Bad signature gives 401. `payment_result.response_status === 'A'` means paid.
4. The return URL page only shows a message. It never marks anything paid.

## Plan linkage (design only, no database change yet)
Table `subscriptions`: `user_id`, `plan`, `status` (pending, active, expired), `cart_id` (unique), `tran_ref` (unique, makes repeated callbacks harmless), `amount`, `currency`, `started_at`, `ends_at`, `updated_at`. On a verified paid callback: find by `cart_id`, ignore if `tran_ref` is already stored, set active and extend `ends_at`. Needs a Supabase migration, which needs the owner's explicit go-ahead.

## Still to verify with PayTabs after the account exists
Endpoint host for Egypt, exact callback field names, whether wallets and Apple Pay are enabled for the account, Gulf card acceptance, recurring/token billing, fees (see research report), test-mode keys.
