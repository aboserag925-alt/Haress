-- «منتدى الحوار»: أقسام ثابتة، موضوع يكتبه صاحب حساب، وردود.
--
-- القراءة للجميع وتمر بالعامل بمفتاح الخدمة، والكتابة لحساب مسجّل يتحقق العامل من رمز
-- جلسته عند Supabase قبل أي إدراج (src/worker/forum.js). لا تُمنح أي صلاحية لدور
-- المتصفح، فلا يستطيع أحد أن يكتب أو يقرأ صفًا مسودة من العميل مباشرة.
--
-- صاحب الموضوع والرد يُحفظ بمعرّفه (author_id) وبالاسم الذي ظهر به وقت الكتابة
-- (author_name)، فلو غيّر اسمه بعد ذلك يبقى لما كتبه الاسم الذي كُتب به، ولا يحتاج
-- عرض الصفحة إلى قراءة جدول المستخدمين.
--
-- status: 'published' هو الافتراضي. 'pending' و'hidden' محجوزتان لمراجعة قسم
-- «الشبهات والردود» إن أرادها المشرفون لاحقًا؛ القراءة العامة تطلب published وحدها،
-- فالصف غير المنشور لا يظهر لأحد حتى لو أُدرج.

begin;

create table if not exists public.forum_topics (
  id uuid primary key default gen_random_uuid(),
  section text not null check (section in (
    'nukraniyun', 'rawafid', 'ahbash', 'sufiyya', 'ashaira', 'ilhad', 'nasara',
    'shubuhat', 'dawah'
  )),
  title text not null check (char_length(btrim(title)) between 6 and 120),
  body text not null check (char_length(btrim(body)) between 20 and 5000),
  author_id uuid not null references auth.users (id) on delete cascade,
  author_name text not null check (char_length(btrim(author_name)) between 2 and 40),
  status text not null default 'published' check (status in ('published', 'pending', 'hidden')),
  reply_count integer not null default 0 check (reply_count >= 0),
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now()
);

create table if not exists public.forum_replies (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.forum_topics (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 2 and 5000),
  author_id uuid not null references auth.users (id) on delete cascade,
  author_name text not null check (char_length(btrim(author_name)) between 2 and 40),
  status text not null default 'published' check (status in ('published', 'pending', 'hidden')),
  created_at timestamptz not null default now()
);

create index if not exists forum_topics_section_idx
  on public.forum_topics (section, last_activity_at desc)
  where status = 'published';

create index if not exists forum_topics_author_idx
  on public.forum_topics (author_id, created_at desc);

create index if not exists forum_replies_topic_idx
  on public.forum_replies (topic_id, created_at);

create index if not exists forum_replies_author_idx
  on public.forum_replies (author_id, created_at desc);

-- عدّاد الردود وآخر نشاط يُكتبان مع الرد نفسه، فلا يظهر موضوع بردود ولا عدّاد صفر،
-- ولا يحتاج العامل إلى قراءة كل الردود ليعرف عددها.
create or replace function public.forum_reply_activity()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    update public.forum_topics
       set reply_count = reply_count + 1,
           last_activity_at = new.created_at
     where id = new.topic_id;
    return new;
  end if;
  update public.forum_topics
     set reply_count = greatest(reply_count - 1, 0)
   where id = old.topic_id;
  return old;
end
$function$;

revoke all on function public.forum_reply_activity() from public, anon, authenticated;

drop trigger if exists forum_replies_activity on public.forum_replies;
create trigger forum_replies_activity
  after insert or delete on public.forum_replies
  for each row execute function public.forum_reply_activity();

alter table public.forum_topics enable row level security;
alter table public.forum_replies enable row level security;

revoke all on public.forum_topics from public, anon, authenticated;
revoke all on public.forum_replies from public, anon, authenticated;
grant select, insert, update, delete on public.forum_topics to service_role;
grant select, insert, update, delete on public.forum_replies to service_role;

commit;
