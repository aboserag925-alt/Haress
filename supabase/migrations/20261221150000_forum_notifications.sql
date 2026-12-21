-- «منتدى الحوار» — تنبيهات الأعضاء.
--
-- العضو يُنبَّه حين يُرد على موضوعه أو على رده، مرة واحدة لكل رد ولكل مستلم.
-- التنبيه يحمل اسم صاحب الرد ومقتطفًا قصيرًا من نصه، ولا يحمل بريدًا ولا معرّفًا داخليًا.
-- القراءة والتعليم من العامل بعد التحقق من الجلسة، فلا يقرأ عضو تنبيهات غيره.

begin;

create table if not exists public.forum_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('topic_reply', 'reply_reply')),
  topic_id uuid not null references public.forum_topics (id) on delete cascade,
  reply_id uuid references public.forum_replies (id) on delete cascade,
  actor_name text not null check (char_length(btrim(actor_name)) between 1 and 40),
  snippet text not null default '',
  created_at timestamptz not null default now(),
  seen_at timestamptz
);

create index if not exists forum_notifications_user_idx
  on public.forum_notifications (user_id, created_at desc);

alter table public.forum_notifications enable row level security;
revoke all on public.forum_notifications from public, anon, authenticated;
grant select, insert, update, delete on public.forum_notifications to service_role;

commit;
