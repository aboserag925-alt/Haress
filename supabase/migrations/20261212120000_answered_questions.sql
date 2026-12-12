-- «الأسئلة المجابة»: الأسئلة التي يجيب عنها الفريق ويوافق على نشرها.
--
-- الجدول لا يحمل أي بيانات عن السائل: لا بريد، ولا حساب تيليجرام، ولا اسم، ولا رقم.
-- وسيلة التواصل التي يتركها الزائر اختياريًا مع سؤاله تذهب إلى مجموعة تيليجرام الفريق
-- وحدها (src/worker/public-api.js) ولا تُحفظ في الموقع، فحتى لو نُشر السؤال كاملًا
-- لا يمكن ربطه بصاحبه من هذه القاعدة.
--
-- النشر بقرار الفريق: الصف يبدأ مسودة (draft)، ولا يقرأه الزائر إلا بعد أن يصبح
-- published. قراءة الزائر تمر بالعامل بمفتاح الخدمة مع شرط status=published،
-- ولا تُمنح أي صلاحية قراءة لدور المتصفح، فلا يمكن تجاوز حالة النشر من العميل.

begin;

create table if not exists public.answered_questions (
  id uuid primary key default gen_random_uuid(),
  question text not null check (char_length(btrim(question)) between 5 and 1600),
  answer text not null check (char_length(btrim(answer)) between 1 and 8000),
  category text not null check (category in ('worship', 'transactions', 'creed', 'family')),
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists answered_questions_public_idx
  on public.answered_questions (published_at desc)
  where status = 'published';

alter table public.answered_questions enable row level security;
revoke all on public.answered_questions from public, anon, authenticated;
grant select, insert, update, delete on public.answered_questions to service_role;

commit;
