-- تعريف واحد معتمد لدالة record_ai_approval.
--
-- الدالة اتعرّفت خمس مرات في تاريخ الهجرات (202611140001، 20261118172423،
-- 20261118172518، 20261118172523، 20261119060202)، وثلاثة من التعريفات القديمة بلا
-- فحص المهمة الملوّثة (tainted). الترتيب الحالي يخلّي التعريف المحمي هو النافذ، لكن
-- سلامة ذلك تعتمد على ترتيب الملفات وحده: ملف هجرة واحد يتأخر أو يُعاد ترتيبه يرجع
-- نسخة تقبل موافقة بشرية على مهمة ملوّثة.
--
-- هذه الهجرة تعيد التعريف المحمي نفسه (مطابق لـ20261119060202 حرفيًا) بعد كل ما سبقها،
-- فيصير التعريف النافذ محددًا بالاسم لا بالترتيب. التعريفات القديمة باقية في تاريخ
-- الهجرات لأنها طُبقت فعلًا، ولا تُعدَّل هجرة مطبقة.
begin;

create or replace function public.record_ai_approval(
  p_task_id uuid,
  p_actor_user_id uuid,
  p_action text,
  p_decision text,
  p_reason text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.ai_tasks%rowtype;
  v_approval_id uuid;
  v_actor uuid;
begin
  if p_task_id is null or p_actor_user_id is null
     or p_action is null or p_decision is null
     or p_action not in ('IMPLEMENT','MERGE')
     or p_decision not in ('APPROVED','REJECTED') then
    raise exception 'Invalid approval request';
  end if;
  if p_decision = 'REJECTED'
     and pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason,''))) = 0 then
    raise exception 'A reason is required when rejecting an approval';
  end if;
  /* الفاعل ليس معاملًا حرًّا: لو الطلب جاي بجلسة مستخدم (auth.uid() موجود) فهو المرجع،
     وأي تعارض مع الوسيط يُرفض. النداء بمفتاح الخدمة وحده بلا جلسة يبقى على الوسيط،
     وهو محكوم بفحص المشرف تحته. */
  v_actor := coalesce(auth.uid(), p_actor_user_id);
  if auth.uid() is not null and p_actor_user_id is distinct from auth.uid() then
    raise exception 'Approval actor does not match the signed-in user';
  end if;
  if not exists (
    select 1 from public.admin_users
    where user_id = v_actor
  ) then
    raise exception 'Administrator authorization required';
  end if;

  select * into v_task from public.ai_tasks where id = p_task_id for update;
  if not found then raise exception 'AI task not found'; end if;
  if v_task.tainted then raise exception 'Tainted tasks cannot be approved'; end if;
  if p_action = 'IMPLEMENT' and v_task.status <> 'WAITING_APPROVAL' then
    raise exception 'Task is not waiting for implementation approval';
  end if;
  if p_action = 'MERGE' and v_task.status <> 'READY_FOR_REVIEW' then
    raise exception 'Task is not ready for human review';
  end if;

  insert into public.ai_approvals(task_id,actor_user_id,action,decision,reason)
  values (p_task_id,v_actor,p_action,p_decision,pg_catalog.left(coalesce(p_reason,''),1000))
  returning id into v_approval_id;

  if p_action = 'IMPLEMENT' then
    update public.ai_tasks
      set status = case when p_decision = 'APPROVED' then 'APPROVED' else 'REJECTED' end,
          approved = (p_decision = 'APPROVED'),
          approval_id = v_approval_id,
          updated_at = pg_catalog.now()
      where id = p_task_id;
  else
    update public.ai_tasks
      set status = case when p_decision = 'APPROVED' then 'HUMAN_APPROVED' else 'REJECTED' end,
          human_approved = (p_decision = 'APPROVED'),
          human_approval_id = v_approval_id,
          updated_at = pg_catalog.now()
      where id = p_task_id;
  end if;

  insert into public.ai_audit_events(event_type,actor_user_id,metadata)
  values (
    case when p_decision = 'REJECTED' then 'ai.approval.rejected' else 'ai.approval.granted' end,
    v_actor,
    pg_catalog.jsonb_build_object('task_id',p_task_id,'result',p_decision,'action',p_action)
  );
  return v_approval_id;
end;
$$;

revoke all on function public.record_ai_approval(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.record_ai_approval(uuid,uuid,text,text,text) to service_role;

commit;
