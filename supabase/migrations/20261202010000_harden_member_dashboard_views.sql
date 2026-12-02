-- Harden the member dashboard views.
--
-- public.member_discipline and public.member_progress aggregate member-owned rows
-- (lecture_attendance, reward_points, badges). Both were created without
-- security_invoker, so they execute with the rights of their owner (postgres) and
-- bypass the row level security that limits a member to their own rows. Both also
-- kept the default public-schema grants, so the anon role could read them.
--
-- Net effect: once attendance or points exist, any signed-in member reading
-- member_progress would see every other member's attendance counts, discipline
-- percentage and points, and an anonymous caller could read the same rows.
--
-- This migration, for each view that exists:
--   1. switches it to security_invoker so the caller's RLS policies apply;
--   2. revokes every privilege from anon, authenticated and the PUBLIC pseudo-role;
--   3. grants authenticated read access only, nothing that could modify rows.
--
-- service_role keeps its own explicit grants and is not touched.
--
-- The views are guarded because they are not created by this repository's
-- migrations yet: on a database where they do not exist the migration is a no-op.
-- Requires PostgreSQL 15 or newer (security_invoker views).

begin;

do $$
declare
  v_view text;
begin
  foreach v_view in array array['member_discipline', 'member_progress']
  loop
    if to_regclass(format('public.%I', v_view)) is null then
      raise notice 'public.% not found, skipping', v_view;
      continue;
    end if;

    execute format('alter view public.%I set (security_invoker = true)', v_view);
    execute format('revoke all on public.%I from anon, authenticated, public', v_view);
    execute format('grant select on public.%I to authenticated', v_view);
  end loop;
end;
$$;

commit;
