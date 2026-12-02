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
-- It also adds one narrow policy the member views need. The admin policies on
-- lecture_attendance and reward_points check public.admin_users, which has RLS on
-- and no SELECT policy, so under security_invoker an administrator reading the
-- views could not evaluate that check. Authenticated users get SELECT on
-- admin_users limited to their own row, which is enough for the policy to run and
-- exposes no other administrator's id.
--
-- service_role keeps its own explicit grants and is not touched.
--
-- The views are created by 20261120001719_lecture_attendance_and_rewards.sql; the
-- guards below keep this migration a no-op on a database where they do not exist.
-- Requires PostgreSQL 15 or newer (security_invoker views).

begin;

do $$
declare
  v_view text;
  v_view_found boolean := false;
begin
  foreach v_view in array array['member_discipline', 'member_progress']
  loop
    if to_regclass(format('public.%I', v_view)) is null then
      raise notice 'public.% not found, skipping', v_view;
      continue;
    end if;

    v_view_found := true;

    execute format('alter view public.%I set (security_invoker = true)', v_view);
    execute format('revoke all on public.%I from anon, authenticated, public', v_view);
    execute format('grant select on public.%I to authenticated', v_view);
  end loop;

  if v_view_found and to_regclass('public.admin_users') is not null then
    execute 'grant select on public.admin_users to authenticated';
    execute 'drop policy if exists "Users can read their own admin status" on public.admin_users';
    execute 'create policy "Users can read their own admin status" on public.admin_users'
         || ' for select to authenticated using ((select auth.uid()) = user_id)';
  end if;
end;
$$;

commit;
