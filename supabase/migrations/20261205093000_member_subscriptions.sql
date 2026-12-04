-- Member subscriptions and the members-only early-access lane.
--
-- A subscriber is a status on the member account, not a browser flag:
--   * public.member_subscriptions holds one row per member who ever subscribed, keyed by
--     the auth user id. status/source/current_period_end are the only things that decide
--     whether the members section opens.
--   * No browser role may write this table. The Worker writes it with the service role
--     after it has verified a supervisor, so a member cannot set their own badge. A member
--     can read their own row and nothing else.
--   * When the payment gateway is live it writes the same row (status = 'active',
--     source = 'paymob', current_period_end = the paid period). Nothing else has to change:
--     the gate, the badge and the welcome all read this row.
--
-- public.member_early_access is the "members first" lane: content the administration
-- publishes to subscribers before it goes public. It is never readable by a browser role,
-- so it can only be served through the Worker's subscription gate.

begin;

create table if not exists public.member_subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'none' check (status in ('none', 'pending', 'active', 'canceled', 'expired')),
  plan text not null default '' check (char_length(plan) <= 60),
  started_at timestamptz,
  current_period_end timestamptz,
  source text not null default 'manual' check (source in ('manual', 'paymob', 'paytabs', 'system')),
  granted_by uuid references auth.users (id) on delete set null,
  note text not null default '' check (char_length(note) <= 400),
  welcome_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists member_subscriptions_status_idx
  on public.member_subscriptions (status, current_period_end);

create table if not exists public.member_early_access (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 180),
  summary text not null default '' check (char_length(summary) <= 800),
  url text check (url is null or url ~ '^https://'),
  kind text not null default 'lecture' check (kind in ('lecture', 'audio', 'video', 'book')),
  available_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.member_subscriptions enable row level security;
alter table public.member_early_access enable row level security;

-- Closed to every browser role first, then the single read a member needs is granted back.
revoke all on table public.member_subscriptions, public.member_early_access from anon, authenticated, public;
grant select on table public.member_subscriptions to authenticated;
grant all on table public.member_subscriptions, public.member_early_access to service_role;

drop policy if exists "Members read their own subscription" on public.member_subscriptions;
create policy "Members read their own subscription"
  on public.member_subscriptions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop trigger if exists trg_member_subscriptions_updated_at on public.member_subscriptions;
create trigger trg_member_subscriptions_updated_at
  before update on public.member_subscriptions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_member_early_access_updated_at on public.member_early_access;
create trigger trg_member_early_access_updated_at
  before update on public.member_early_access
  for each row execute function public.set_updated_at();

commit;
