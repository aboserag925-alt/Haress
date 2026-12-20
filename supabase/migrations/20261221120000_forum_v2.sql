-- «منتدى الحوار» — النسخة الثانية: اسم دائم لكل عضو، وأدوار الكتابة.
--
-- forum_profiles: صف واحد لكل عضو كتب في المنتدى، فيه الاسم الذي يظهر للناس والدور.
--   الدور هنا للكتابة في المنتدى فقط، ولا يمنح شيئًا في لوحة الإدارة:
--     member  — أي حساب مسجّل: يكتب في الأقسام المفتوحة.
--     debater — محاور مزكّى: يكتب في «الشبهات والردود» كذلك.
--     editor  — محرر: يكتب في كل الأقسام.
--   المشرفون لا يحتاجون صفًا هنا: العامل يقرأ admin_users كما هو.
--
-- التثبيت والقفل وتاريخ التعديل تُضاف إلى الجدولين، فتظهر الشارة في القائمة ويُمنع الرد
-- على موضوع مقفل من الخادم لا من المتصفح وحده.

begin;

create table if not exists public.forum_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 2 and 40),
  role text not null default 'member' check (role in ('member', 'debater', 'editor')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.forum_topics add column if not exists pinned boolean not null default false;
alter table public.forum_topics add column if not exists locked boolean not null default false;
alter table public.forum_topics add column if not exists edited_at timestamptz;
alter table public.forum_replies add column if not exists edited_at timestamptz;

create index if not exists forum_topics_pinned_idx
  on public.forum_topics (section, pinned desc, last_activity_at desc)
  where status = 'published';

alter table public.forum_profiles enable row level security;
revoke all on public.forum_profiles from public, anon, authenticated;
grant select, insert, update, delete on public.forum_profiles to service_role;

commit;
