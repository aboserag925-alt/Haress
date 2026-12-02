-- Reconciled into repo history 2026-12-02: version 20261119060814 was applied to the production
-- Supabase project out of band, before any file for it existed in this repo. Body restored
-- verbatim from branch fix/security-invoker-member-views. The version is already recorded in
-- production supabase_migrations.schema_migrations, so it will not re-run there; this file
-- exists so repo history matches production and fresh database replays build the same schema.
-- Preserve the original task request alongside its review lifecycle.
-- Additive and safe for existing task rows; no existing data is rewritten.
begin;
alter table public.ai_tasks add column if not exists task_type text;
alter table public.ai_tasks add column if not exists title text;
alter table public.ai_tasks add column if not exists description text;
do $constraint$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname='ai_tasks_task_type_check'
      and conrelid='public.ai_tasks'::regclass
  ) then
    alter table public.ai_tasks
      add constraint ai_tasks_task_type_check
      check (task_type is null or task_type in ('suggestion','security','implementation','ux','content','performance','product'));
  end if;
end
$constraint$;
commit;
