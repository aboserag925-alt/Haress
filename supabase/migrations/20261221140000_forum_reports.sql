-- «منتدى الحوار» — إبلاغات الأعضاء عن المشاركات.
--
-- العضو يبلّغ عن موضوع أو رد، والإبلاغ يظهر للمشرفين وحدهم في قائمة واحدة.
-- لا يُحفظ نصّ من العضو غير السبب المختصر (٤–٥٠٠ حرف)، ولا تُحذف المشاركة تلقائيًا:
-- الحذف قرار مشرف، حتى لا يصير الإبلاغ سلاحًا ضد المخالف.
--
-- إبلاغ واحد لكل عضو عن المشاركة نفسها (unique)، فلا تُغرق القائمة بإبلاغات متكررة.

begin;

create table if not exists public.forum_reports (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('topic', 'reply')),
  target_id uuid not null,
  topic_id uuid references public.forum_topics (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 4 and 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (reporter_id, target_type, target_id)
);

create index if not exists forum_reports_open_idx
  on public.forum_reports (status, created_at desc);

alter table public.forum_reports enable row level security;
revoke all on public.forum_reports from public, anon, authenticated;
grant select, insert, update, delete on public.forum_reports to service_role;

commit;
