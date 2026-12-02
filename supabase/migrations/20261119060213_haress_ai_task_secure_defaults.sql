-- Reconciled into repo history 2026-12-02: version 20261119060213 was applied to the production
-- Supabase project out of band, before any file for it existed in this repo. Body restored
-- verbatim from branch fix/security-invoker-member-views. The version is already recorded in
-- production supabase_migrations.schema_migrations, so it will not re-run there; this file
-- exists so repo history matches production and fresh database replays build the same schema.

alter table public.ai_tasks
  alter column requires_approval set default true,
  alter column tainted set default true,
  alter column source set default 'suggestion';
