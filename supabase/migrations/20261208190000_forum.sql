-- منتدى الحوار على موقع حارس (استراحة أهل الأثر).
--
-- الشكل:
--   * forum_groups     — الأقسام الكبرى الثلاثة: الحوار المفتوح، الشبهات والردود، ملتقى الدعاة وطلاب العلم.
--   * forum_categories — الأقسام التي يفتحها الزائر، ولكل قسم review_required: هل المراجعة قبل النشر إلزامية فيه؟
--   * forum_threads    — الموضوع ورأسه، بحالة نشر واحدة (pending/published/rejected/hidden).
--   * forum_posts      — المشاركات، ولكل مشاركة حالتها: قد تُعتمد في موضوع منشور أو تنتظر.
--   * forum_profiles   — اسم العرض الذي يظهر للناس. لا بريد ولا أي بيانات حساب.
--   * forum_roles      — من يراجع ويدير (moderator/admin). والمدير الحالي في admin_users يُعامل مديرًا هنا.
--   * forum_moderation_log — سجل كل اعتماد أو رفض أو إخفاء: مَن فعله ومتى وعلى ماذا.
--
-- الحماية:
--   * الجداول كلها RLS مفعّل ومقفولة على anon و authenticated تمامًا (revoke all)،
--     والقراءة العامة والكتابة تمر عبر الـWorker بمفتاح service_role بعد التحقق من الجلسة والدور.
--     فلا يستطيع متصفح أن يقرأ موضوعًا معلّقًا أو مشاركة مرفوضة، ولا أن يمنح نفسه دورًا.
--   * المراجعة إلزامية في قسم الشبهات والردود (review_required = true)، واختيارية في بقية الأقسام،
--     وقابلة للتحويل لكل قسم من إعدادات المشرفين دون أي تغيير في الكود.

begin;

create table if not exists public.forum_groups (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  title text not null check (char_length(trim(title)) between 2 and 120),
  summary text not null default '' check (char_length(summary) <= 400),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.forum_categories (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.forum_groups (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  title text not null check (char_length(trim(title)) between 2 and 120),
  summary text not null default '' check (char_length(summary) <= 400),
  position integer not null default 0,
  review_required boolean not null default false,
  read_only boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists forum_categories_group_idx
  on public.forum_categories (group_id, position);

create table if not exists public.forum_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  status text not null default 'active' check (status in ('active', 'muted', 'banned')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.forum_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('moderator', 'admin')),
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now()
);

create table if not exists public.forum_threads (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.forum_categories (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 4 and 180),
  status text not null default 'pending' check (status in ('pending', 'published', 'rejected', 'hidden')),
  pinned boolean not null default false,
  locked boolean not null default false,
  posts_count integer not null default 0,
  last_activity_at timestamptz not null default now(),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists forum_threads_category_idx
  on public.forum_threads (category_id, status, pinned desc, last_activity_at desc);
create index if not exists forum_threads_status_idx
  on public.forum_threads (status, created_at desc);
create index if not exists forum_threads_author_idx
  on public.forum_threads (author_id, created_at desc);

create table if not exists public.forum_posts (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.forum_threads (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(trim(body)) between 2 and 8000),
  status text not null default 'pending' check (status in ('pending', 'published', 'rejected', 'hidden')),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists forum_posts_thread_idx
  on public.forum_posts (thread_id, status, created_at);
create index if not exists forum_posts_status_idx
  on public.forum_posts (status, created_at desc);
create index if not exists forum_posts_author_idx
  on public.forum_posts (author_id, created_at desc);

create table if not exists public.forum_moderation_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (char_length(action) between 2 and 40),
  target_type text not null check (target_type in ('thread', 'post', 'category', 'role', 'verification')),
  target_id uuid,
  note text not null default '' check (char_length(note) <= 400),
  created_at timestamptz not null default now()
);

create index if not exists forum_moderation_log_recent_idx
  on public.forum_moderation_log (created_at desc);

alter table public.forum_groups enable row level security;
alter table public.forum_categories enable row level security;
alter table public.forum_profiles enable row level security;
alter table public.forum_roles enable row level security;
alter table public.forum_threads enable row level security;
alter table public.forum_posts enable row level security;
alter table public.forum_moderation_log enable row level security;

-- مقفولة على أدوار المتصفح أولًا، ثم يُمنح service_role وحده ما يحتاجه.
revoke all on table public.forum_groups, public.forum_categories, public.forum_profiles,
  public.forum_roles, public.forum_threads, public.forum_posts, public.forum_moderation_log
  from anon, authenticated, public;
grant all on table public.forum_groups, public.forum_categories, public.forum_profiles,
  public.forum_roles, public.forum_threads, public.forum_posts, public.forum_moderation_log
  to service_role;

drop trigger if exists trg_forum_categories_updated_at on public.forum_categories;
create trigger trg_forum_categories_updated_at
  before update on public.forum_categories
  for each row execute function public.set_updated_at();

drop trigger if exists trg_forum_profiles_updated_at on public.forum_profiles;
create trigger trg_forum_profiles_updated_at
  before update on public.forum_profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_forum_threads_updated_at on public.forum_threads;
create trigger trg_forum_threads_updated_at
  before update on public.forum_threads
  for each row execute function public.set_updated_at();

drop trigger if exists trg_forum_posts_updated_at on public.forum_posts;
create trigger trg_forum_posts_updated_at
  before update on public.forum_posts
  for each row execute function public.set_updated_at();

-- الأقسام التي طلبها المشرف. on conflict do nothing: تشغيل الميجريشن مرة أخرى لا يمسّ شيئًا
-- ولا يغيّر إعداد مراجعة اختاره المشرف من لوحة الإعدادات.
insert into public.forum_groups (slug, title, summary, position) values
  ('open-dialogue', 'منتدى الحوار المفتوح', 'حوار بالحسنى مع المخالفين، بضوابط أهل العلم وأدب المناظرة. القراءة للجميع والكتابة للمسجلين.', 1),
  ('doubts', 'قسم الشبهات والردود', 'شبهات تُورد على الإسلام أو على منهج أهل السنة، وردود المحاورين المعتمدين، بإشراف الشيخ الدكتور خالد الحارس.', 2),
  ('duat', 'ملتقى الدعاة وطلاب العلم', 'مقالات ومساهمات الدعاة وطلاب العلم، وملخصات وفوائد يراجعها المشرفون.', 3)
on conflict (slug) do nothing;

insert into public.forum_categories (group_id, slug, title, summary, position, review_required)
select g.id, v.slug, v.title, v.summary, v.position, v.review_required
from public.forum_groups g
join (values
  ('open-dialogue', 'nukraniyyun', 'النكرانيون', 'من ينكر حجية السنة النبوية ويحتج بالقرآن وحده، وما يُورد عليه.', 1, false),
  ('open-dialogue', 'rawafid', 'الروافض', 'حوار علمي مع الشيعة الإمامية، وبيان ما يخالفون فيه أهل السنة بالدليل.', 2, false),
  ('open-dialogue', 'ahbash', 'الأحباش', 'منهج جمعية الأحباش ومخالفاتهم لأهل السنة في العقيدة والمنهج.', 3, false),
  ('open-dialogue', 'sufiyya', 'الصوفية', 'الغلو في الأولياء والأوراد، والفرق بين التصوف السني وما أحدثه المتأخرون.', 4, false),
  ('open-dialogue', 'ashaira', 'الأشاعرة', 'مسائل الصفات والقدر بين الأشعرية وأهل السنة، بالأدب والدليل.', 5, false),
  ('open-dialogue', 'mulhida', 'الملاحدة', 'شبهات الملاحدة حول وجود الله والنبوة والغيب، والرد عليها.', 6, false),
  ('open-dialogue', 'nasara', 'النصارى', 'حوار مع النصارى في التوحيد والتثليث والكتب والأناجيل.', 7, false),
  ('doubts', 'shubuhat', 'الشبهات والردود', 'تُعرض الشبهة ويُكتب الرد عليها. كل مشاركة تُراجع قبل النشر.', 1, true),
  ('duat', 'maqalat', 'مقالات الدعاة', 'مقالات دعوية وعلمية من الدعاة.', 1, false),
  ('duat', 'musahamat', 'مساهمات طلاب العلم', 'فوائد ومساهمات وملخصات يشاركها طلاب العلم.', 2, false)
) as v (group_slug, slug, title, summary, position, review_required)
  on v.group_slug = g.slug
on conflict (slug) do nothing;

-- التحقق العلمي: طبقة ثانية بعد المراجعة التحريرية.
-- المراجعة التحريرية هي التي تعتمد نشر الموضوع أو الرد (forum_threads.status / forum_posts.status).
-- التحقق العلمي سجل مستقل: مادة بعينها، مَن تحقّق منها، وتاريخ التحقق، ونتيجته، وخلاصته.
create table if not exists public.forum_verifications (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 4 and 180),
  scope text not null default 'other' check (scope in ('hadith', 'quote', 'translation', 'creed', 'refutation', 'other')),
  thread_id uuid references public.forum_threads (id) on delete set null,
  reviewer_id uuid references auth.users (id) on delete set null,
  reviewer_name text not null default '' check (char_length(reviewer_name) <= 80),
  verdict text not null default 'verified' check (verdict in ('verified', 'verified_with_notes', 'rejected')),
  summary text not null default '' check (char_length(summary) <= 1200),
  status text not null default 'published' check (status in ('published', 'hidden')),
  created_by uuid references auth.users (id) on delete set null,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists forum_verifications_published_idx
  on public.forum_verifications (status, verified_at desc);

alter table public.forum_verifications enable row level security;

revoke all on table public.forum_verifications from anon, authenticated, public;
grant all on table public.forum_verifications to service_role;

commit;
