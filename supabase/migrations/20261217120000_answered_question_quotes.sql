-- «الأسئلة والأجوبة» بصيغة «الموقف»: الجواب المنشور يُسنَد بأقوالٍ حرفية، ولكل قول قائله
-- وكتابه وموضعه (صفحة مطبوعة أو موضع في النصّ).
--
-- العمود إضافي وافتراضي فارغ، فالأسئلة القديمة تُقرأ كما هي بلا أقوال، ولا يُختلق لها مصدر.
-- التحقق من شكل كل قول (نصّ حرفيّ + قائل + كتاب + موضع) في العامل
-- (src/worker/answered-questions.js ← normalizeQuotes)، وهنا يُضمن أن العمود قائمة فقط،
-- فلا يدخل نصّ حرّ مكان الأقوال. لا بيانات عن السائل هنا ولا في أي عمود من الجدول.

begin;

alter table public.answered_questions
  add column if not exists quotes jsonb not null default '[]'::jsonb;

alter table public.answered_questions
  drop constraint if exists answered_questions_quotes_is_array;

alter table public.answered_questions
  add constraint answered_questions_quotes_is_array check (jsonb_typeof(quotes) = 'array');

commit;
