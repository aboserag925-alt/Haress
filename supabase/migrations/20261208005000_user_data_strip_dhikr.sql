-- Keeps dhikr counters out of public.user_data and out of the browser, without
-- destroying what is already stored.
--
-- The app no longer uploads dhikr counters (app/v3/user-data-sync.js). Two things can
-- still put them in the row: an older page served from a cache, and the save path
-- itself, which replaces the whole data object. This migration:
--   1. creates public.user_data_dhikr_archive, readable by the service role only;
--   2. moves every snapshot stored today into it once and drops the key from the row,
--      so the page never receives counters again;
--   3. adds a BEFORE INSERT OR UPDATE guard that drops a dhikr key sent by any client,
--      and archives a snapshot that predates this change instead of losing it.
-- Nothing is destroyed: the snapshot moves to the archive. Restoring it is one update
-- from that table; deleting it is one delete there (the guard cannot put it back,
-- because after this migration no row holds the key).
--
-- Row level security on public.user_data, its columns and its grants are unchanged.

begin;

create table if not exists public.user_data_dhikr_archive (
  user_id uuid primary key references auth.users(id) on delete cascade,
  dhikr jsonb not null,
  archived_at timestamptz not null default now(),
  reason text not null default 'dhikr counters stopped syncing on 2026-12-08'
);

alter table public.user_data_dhikr_archive enable row level security;
revoke all on public.user_data_dhikr_archive from public, anon, authenticated;
grant all on public.user_data_dhikr_archive to service_role;

comment on table public.user_data_dhikr_archive is
  'Dhikr counter snapshots kept out of public.user_data since 2026-12-08. Service role only; the app never reads it.';

create or replace function public.user_data_strip_dhikr()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'UPDATE'
     and old.data is not null
     and jsonb_typeof(old.data) = 'object'
     and old.data ? 'dhikr'
     and jsonb_typeof(old.data -> 'dhikr') <> 'null' then
    insert into public.user_data_dhikr_archive (user_id, dhikr)
    values (old.user_id, old.data -> 'dhikr')
    on conflict (user_id) do nothing;
  end if;

  if new.data is not null and jsonb_typeof(new.data) = 'object' then
    new.data := new.data - 'dhikr';
  end if;

  return new;
end;
$$;

comment on function public.user_data_strip_dhikr() is
  'Drops dhikr counters from public.user_data writes and archives a snapshot stored before 2026-12-08 instead of deleting it.';

drop trigger if exists user_data_strip_dhikr on public.user_data;
create trigger user_data_strip_dhikr
  before insert or update on public.user_data
  for each row
  execute function public.user_data_strip_dhikr();

-- Move the snapshots that exist today: the guard archives each one once, then the key
-- leaves the row. Idempotent, and it touches no other key.
update public.user_data set data = data - 'dhikr' where data ? 'dhikr';

commit;
