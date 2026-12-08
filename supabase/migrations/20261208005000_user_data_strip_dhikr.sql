-- Keeps dhikr counters out of public.user_data without deleting what is already stored.
--
-- The app no longer uploads dhikr counters (see app/v3/user-data-sync.js), but two
-- things can still put them in the row: an older page still served from a cache, and
-- the save path itself, which replaces the whole data object, so the first sync from a
-- new client would drop a counter snapshot written before this change. This guard:
--   * INSERT: removes any dhikr key the client sends.
--   * UPDATE: replaces any dhikr key the client sends with the value already stored, so
--     no new counter is ever written and the stored snapshot survives the next sync.
-- The stored snapshot is frozen, not deleted, and the read path is untouched: the app
-- ignores the key on read. To purge the snapshot later, drop this trigger first (or run
-- the cleanup with `alter table public.user_data disable trigger user_data_strip_dhikr`),
-- otherwise the trigger puts it back.
--
-- Row level security, columns and grants are not changed by this migration.

begin;

create or replace function public.user_data_strip_dhikr()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.data is null or jsonb_typeof(new.data) <> 'object' then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.data is not null
     and jsonb_typeof(old.data) = 'object'
     and old.data ? 'dhikr'
     and jsonb_typeof(old.data -> 'dhikr') <> 'null' then
    new.data := jsonb_set(new.data, '{dhikr}', old.data -> 'dhikr', true);
  else
    new.data := new.data - 'dhikr';
  end if;

  return new;
end;
$$;

comment on function public.user_data_strip_dhikr() is
  'Drops dhikr counters from public.user_data writes and freezes a snapshot stored before this change instead of deleting it.';

drop trigger if exists user_data_strip_dhikr on public.user_data;
create trigger user_data_strip_dhikr
  before insert or update on public.user_data
  for each row
  execute function public.user_data_strip_dhikr();

commit;
