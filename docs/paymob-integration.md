# Paymob subscription payments

Status: **built, off, not merged, no real payment.** The code is in `src/worker/paymob.js` and
`app/v3/pay.html`, the tables in `supabase/migrations/20261207180000_subscription_orders.sql`.
Nothing runs until the owner sets the keys below **and** the EGP amount, and the migration is
applied to a database. The manual path (admin activates, InstaPay / Vodafone Cash / IBAN) is
untouched and stays the fallback.

## What is in the box

| Piece | Where |
| --- | --- |
| Order table + payment-event log | `supabase/migrations/20261207180000_subscription_orders.sql` |
| Worker routes, signature check, activation | `src/worker/paymob.js` |
| Payment page (choose plan, return, result) | `app/v3/pay.html`, `app/v3/pay.js` |
| Entry point from the members section | `#membersPayCta` in `app/v3/index.html`, shown only when the API says payments are on |
| Tests | `src/worker/paymob.test.mjs`, `app/v3/pay.test.js`, `supabase/subscription-orders.test.js` |

## Routes

| Route | Who | What it does |
| --- | --- | --- |
| `GET /api/pay/paymob/plans` | anyone | The plans, amount and currency as configured, and whether checkout is open (`enabled`). Never returns a key. |
| `POST /api/pay/paymob/checkout` | signed-in member | Body `{plan}` only. Writes a `pending` order, asks Paymob for an order and a payment key, returns the iframe URL. |
| `POST /api/pay/paymob/webhook` | Paymob | The processed callback. HMAC-SHA512 is checked first; then the order is matched, the amount compared, the event logged, the order paid and the subscription extended. |
| `GET /api/pay/paymob/status?ref=...` | the payer | One order that belongs to the caller. What the result page shows. |

## Secrets (Cloudflare Worker secrets, never in the repo)

`PAYMOB_ENABLED=true`, `PAYMOB_API_KEY`, `PAYMOB_HMAC_SECRET`, `PAYMOB_INTEGRATION_ID_CARD`,
`PAYMOB_IFRAME_ID`, and optionally `PAYMOB_CURRENCY`, `PAYMOB_AMOUNT_MONTHLY`,
`PAYMOB_AMOUNT_YEARLY`.

The amount and currency live in `PAYMOB_PLANS` in `src/worker/paymob.js` (default currency
`EGP`, amounts `null`). While an amount is `null` the checkout answers `409
pricing_unconfirmed` and the site shows the manual path.

## Currency: open decision

The site sells in USD ($5/month, $50/year) by Mohamed's decision. The Paymob account is Egyptian
and settles in EGP. Before anything is switched on, Paymob has to confirm which of these applies
to this MID:

1. the charge can be created in USD and Paymob converts on settlement, or
2. the charge must be in EGP, and the EGP amount is fixed by us (then a $5 price moves with the
   exchange rate unless it is repriced), or
3. the account is EGP-only and a USD price cannot be charged at all.

Only after that answer does the EGP amount in `PAYMOB_PLANS` get a number. The prices shown on
the site are not read from this file and are not changed by it.

## How a payment is made safe

* **Signature.** `HMAC-SHA512(HMAC secret, concatenated fields)` in Paymob's documented order
  (`amount_cents`, `created_at`, `currency`, `error_occured`, `has_parent_transaction`, `obj.id`,
  `integration_id`, `is_3d_secure`, `is_auth`, `is_capture`, `is_refunded`,
  `is_standalone_payment`, `is_voided`, `order.id`, `owner`, `pending`, `source_data.pan`,
  `source_data.sub_type`, `source_data.type`, `success`), compared in constant time against the
  `hmac` query parameter. A wrong or missing signature is `401` and nothing is written.
* **The amount is ours.** The plan, amount and currency come from the server. The browser cannot
  send them. A callback whose `amount_cents` or `currency` differs from the order is logged as
  `amount_mismatch` and never activates.
* **One activation per payment.** `subscription_payment_events.dedupe_key` is unique and inserted
  with `resolution=ignore-duplicates`, so a repeated callback stops there. The order then moves
  `pending -> paid` in one conditional `PATCH` (`status=eq.pending`); only the request that wins
  that update extends the subscription. A second transaction on an already-paid order changes
  nothing.
* **Renewal, not restart.** A paid period starts where a still-running period ends, so paying
  early never shortens a subscription.
* **Refunds.** `is_refunded` / `is_voided` marks the order `refunded` and cancels a subscription
  whose `source` is `paymob`. A subscription a supervisor activated by hand (`source=manual`) is
  left alone.
* **The browser is never trusted.** The return URL only shows a message; the page asks
  `/api/pay/paymob/status` with the member's session, and that reads our own table.

## Go-live checklist

1. Paymob approves the account and the EGP answer above is settled.
2. Apply the migration to `haress-test` first, run the tests, then to production (merging to
   `main` applies migrations automatically, so this must be deliberate).
3. Set the worker secrets above on the test deployment, with a small test amount.
4. In the Paymob dashboard, set the integration's **processed callback** URL to
   `https://horrass96.com/api/pay/paymob/webhook` and its **response callback** URL to
   `https://horrass96.com/v3/pay.html`.
5. Pay once with a Paymob test card; check the order row, the event log and the subscription row.
6. Repeat the callback with the same payload (curl) and confirm `duplicate: true` and no second
   period.
7. Only then set the live amounts, `PAYMOB_ENABLED=true` on production, and add the payment link
   to `/v3/subscription.html` if wanted.

## Known limits

* The Paymob "Accept" endpoints used here (`/api/auth/tokens`, `/api/ecommerce/orders`,
  `/api/acceptance/payment_keys`, `/api/acceptance/iframes/{id}`) are the documented hosted
  checkout path, but they must be confirmed against the dashboard's integration page for this
  MID once the account is out of review. Paymob also offers the newer Intention API + Unified
  Checkout; swapping to it touches only `checkoutRoute`.
* Mobile wallets are off on this account (per the onboarding), so only the card integration id is
  wired. A wallet integration id would be a second `integration_id` in the payment-key request.
* Billing data is `NA` except the member's email: the site does not collect a phone number or an
  address, and Paymob accepts the placeholder block.
* No admin screen lists the orders yet. A paid order whose activation failed (`period_missing` in
  the webhook answer) is visible in Supabase and is finished by hand from `/admin`, which still
  activates and cancels subscriptions.
* There is no rate limit on `checkout`; a member could create several pending Paymob orders. They
  cost nothing until paid, and only a paid one activates anything.
