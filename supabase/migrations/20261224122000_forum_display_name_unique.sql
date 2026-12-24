-- اسم العرض في المنتدى يصير فريدًا.
--
-- كان أي عضو يختار اسمًا مطابقًا لاسم عضو آخر، فيظهر في «الشبهات والردود» باسم غيره.
-- الفهرس الفريد على الشكل المطبَّع (بلا مسافات طرفية، وبلا فرق بين الحروف الكبيرة والصغيرة)
-- يمنع ذلك في القاعدة نفسها، لا في الواجهة وحدها.
--
-- التكرارات الموجودة تُعالج أولًا: كل اسم مكرر بعد الأول يأخذ لاحقة رقمية، فلا يفشل إنشاء
-- الفهرس على قاعدة فيها بيانات.
begin;

with ranked as (
  select user_id,
         pg_catalog.lower(pg_catalog.btrim(display_name)) as key,
         pg_catalog.row_number() over (
           partition by pg_catalog.lower(pg_catalog.btrim(display_name))
           order by created_at, user_id
         ) as position
  from public.forum_profiles
)
update public.forum_profiles p
set display_name = pg_catalog.left(pg_catalog.btrim(p.display_name), 24) || ' ' || pg_catalog.left(p.user_id::text, 6),
    updated_at = pg_catalog.now()
from ranked r
where r.user_id = p.user_id
  and r.position > 1;

create unique index if not exists forum_profiles_display_name_unique
  on public.forum_profiles (pg_catalog.lower(pg_catalog.btrim(display_name)));

commit;
