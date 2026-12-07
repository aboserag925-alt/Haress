-- Subscription orders and the payment-event log for the Paymob checkout.
--
-- One row per attempt to buy a subscription through the payment gateway:
--   * status moves pending -> paid | failed, and paid -> refunded. Nothing else writes it.
--   * merchant_order_id is the reference the site generates before it calls Paymob and sends as
--     merchant_order_id. The processed callback carries it back, so an order is found without
--     trusting anything the browser sends.
--   * paymob_order_id and paymob_transaction_id are unique, so a repeated callback cannot open a
--     second period or overwrite a paid row.
--   * A paid order is what extends public.member_subscriptions. The gate, the badge and the
--     welcome keep reading that table, so no other change is needed.
--   * The admin panel keeps activating and cancelling subscriptions by hand (source = 'manual').
--     That path is untouched and stays the fallback when the gateway is off.
--
-- No browser role may read or write either table. Only the Worker writes them, with the service
-- role, after it has verified the Paymob HMAC. A member sees their own order through the Worker
-- (/api/pay/paymob/status), never through PostgREST.

begin;

create table if not exists public.subscription_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan text not null check (plan in ('monthly', 'yearly')),
  amount numeric(12, 2) not null check (amount > 0),
  currency char(3) not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  merchant_order_id text not null unique check (char_length(merchant_order_id) between 8 and 64),
  paymob_order_id text unique,
  paymob_transaction_id text unique,
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  failed_at timestamptz,
  refunded_at timestamptz,
  note text not null default '' check (char_length(note) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists subscription_orders_user_idx
  on public.subscription_orders (user_id, created_at desc);

create index if not exists subscription_orders_status_idx
  on public.subscription_orders (status, created_at desc);

-- Every callback that reaches the Worker leaves one row here, including the ones that changed
-- nothing. dedupe_key is what makes a repeated callback a no-op: the insert is done with
-- resolution=ignore-duplicates, and an ignored insert returns no row, so the handler stops.
create table if not exists public.subscription_payment_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.subscription_orders (id) on delete cascade,
  merchant_order_id text not null default '' check (char_length(merchant_order_id) <= 64),
  paymob_transaction_id text,
  kind text not null check (kind in ('processed', 'duplicate', 'unknown_order', 'amount_mismatch', 'refund', 'failed')),
  amount_cents bigint,
  currency char(3),
  success boolean,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists subscription_payment_events_order_idx
  on public.subscription_payment_events (order_id, created_at desc);

alter table public.subscription_orders enable row level security;
alter table public.subscription_payment_events enable row level security;

revoke all on table public.subscription_orders, public.subscription_payment_events from anon, authenticated, public;
grant all on table public.subscription_orders, public.subscription_payment_events to service_role;

drop trigger if exists trg_subscription_orders_updated_at on public.subscription_orders;
create trigger trg_subscription_orders_updated_at
  before update on public.subscription_orders
  for each row execute function public.set_updated_at();

commit;
