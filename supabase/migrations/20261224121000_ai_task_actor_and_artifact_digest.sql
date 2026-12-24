-- بندان في مسار مهام الـAI: من ينشئ المهمة، ومن يحسب بصمة الملف.
--
-- ١) create_ai_task_with_audit كانت تقبل أي p_actor_user_id بلا التأكد إنه مشرف، وتكتب
--    اسمه في حدث التدقيق. أي مستخدم عادي (أو مفتاح anon لو وصل للدالة) كان يقدر ينشئ
--    مهمة وتُنسَب لمشرف. الآن تُشترط عضوية public.admin_users كما في record_ai_approval.
--
-- ٢) record_ai_task_analysis كانت تخزّن p_artifact_sha256 كما وصلت من المنادي، فالبصمة
--    «المانعة للتلاعب» كانت بلا قيمة إثباتية: المنادي يكتب أي بصمة تشبه sha256. الآن
--    تُحسب داخل القاعدة من الملف نفسه (sha256 المدمج في PostgreSQL 11+) وتُخزَّن المحسوبة،
--    والوسيط يبقى في التوقيع للتوافق ويُتحقَّق من شكله فقط.
begin;

create or replace function public.create_ai_task_with_audit(
  p_suggestion_id uuid,
  p_actor_user_id uuid,
  p_source text,
  p_task_type text,
  p_title text,
  p_description text,
  p_risk text,
  p_requires_approval boolean,
  p_affected_areas text[]
) returns setof public.ai_tasks
language plpgsql
security definer
set search_path = ''
as $create_task$
declare
  v_task public.ai_tasks%rowtype;
  v_source text;
  v_areas text[];
begin
  if p_source not in ('suggestion','internal')
     or p_risk not in ('low','medium','high','critical')
     or p_requires_approval is null then
    raise exception 'Invalid AI task creation request';
  end if;

  if p_task_type is not null and p_task_type not in
     ('suggestion','security','implementation','ux','content','performance','product') then
    raise exception 'Invalid AI task type';
  end if;

  if p_actor_user_id is null or not exists (
    select 1 from public.admin_users where user_id = p_actor_user_id
  ) then
    raise exception 'Administrator authorization required';
  end if;

  v_source := p_source;
  v_areas := coalesce(p_affected_areas, '{}'::text[]);

  insert into public.ai_tasks(
    suggestion_id,status,risk,confidence,task_type,title,description,
    requires_approval,approved,tainted,source,affected_areas
  ) values (
    p_suggestion_id,'PROPOSED',p_risk,null,p_task_type,
    nullif(pg_catalog.left(coalesce(p_title,''),120),''),
    nullif(pg_catalog.left(coalesce(p_description,''),3000),''),
    p_requires_approval,false,true,v_source,
    v_areas[1:30]
  )
  returning * into v_task;

  insert into public.ai_audit_events(
    event_type,suggestion_id,actor_user_id,metadata
  ) values (
    'ai.task.created',
    v_task.suggestion_id,
    p_actor_user_id,
    pg_catalog.jsonb_build_object(
      'task_id',v_task.id,
      'risk',v_task.risk,
      'affected_areas',v_task.affected_areas
    )
  );

  return next v_task;
  return;
end;
$create_task$;

revoke all on function public.create_ai_task_with_audit(uuid,uuid,text,text,text,text,text,boolean,text[]) from public, anon, authenticated;
grant execute on function public.create_ai_task_with_audit(uuid,uuid,text,text,text,text,text,boolean,text[]) to service_role;

create or replace function public.record_ai_task_analysis(
  p_task_id uuid,
  p_actor_user_id uuid,
  p_status text,
  p_artifact jsonb,
  p_artifact_sha256 text
) returns table (
  task_id uuid,
  artifact_id uuid,
  artifact_sha256 text,
  task_status text
)
language plpgsql
security definer
set search_path = ''
as $record_analysis$
declare
  v_task public.ai_tasks%rowtype;
  v_artifact_id uuid;
  v_version integer;
  v_report jsonb;
  v_agent text;
  v_result text;
  v_data jsonb;
  v_warnings jsonb;
  v_sha256 text;
begin
  if p_task_id is null or p_actor_user_id is null
     or p_status is null or p_status not in ('ANALYZED','FAILED')
     or p_artifact is null or pg_catalog.jsonb_typeof(p_artifact) is distinct from 'object'
     or p_artifact_sha256 is null or p_artifact_sha256 !~ '^[0-9a-f]{64}$'
     or pg_catalog.pg_column_size(p_artifact) > 65536
     or p_artifact->>'taskId' is distinct from p_task_id::text
     or p_artifact->>'createdBy' is distinct from p_actor_user_id::text
     or p_artifact->>'status' is distinct from p_status
     or pg_catalog.jsonb_typeof(p_artifact->'source') is distinct from 'object'
     or pg_catalog.jsonb_typeof(p_artifact->'plan') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_artifact->'plan') > 40
     or pg_catalog.jsonb_typeof(p_artifact->'reports') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_artifact->'reports') > 12 then
    raise exception 'Invalid AI analysis artifact';
  end if;

  if not exists (
    select 1 from public.admin_users where user_id = p_actor_user_id
  ) then
    raise exception 'Administrator authorization required';
  end if;

  /* البصمة تُحسب من الملف نفسه، لا تُقبل من المنادي. */
  v_sha256 := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_artifact::text, 'UTF8')),
    'hex'
  );

  select * into v_task
  from public.ai_tasks
  where id = p_task_id
  for update;

  if not found then raise exception 'AI task not found'; end if;
  if v_task.status <> 'PROPOSED' or v_task.tainted is not true or v_task.approved is not false then
    raise exception 'AI task is not eligible for initial analysis persistence';
  end if;

  for v_report in
    select value from pg_catalog.jsonb_array_elements(p_artifact->'reports')
  loop
    if pg_catalog.jsonb_typeof(v_report) is distinct from 'object'
       or pg_catalog.jsonb_typeof(v_report->'agent') is distinct from 'string'
       or pg_catalog.char_length(v_report->>'agent') not between 1 and 40
       or pg_catalog.jsonb_typeof(v_report->'status') is distinct from 'string'
       or v_report->>'status' not in ('PASS','FAIL','NEEDS_REVIEW','BLOCKED')
       or pg_catalog.jsonb_typeof(v_report->'data') is distinct from 'object'
       or pg_catalog.jsonb_typeof(v_report->'warnings') is distinct from 'array'
       or pg_catalog.jsonb_array_length(v_report->'warnings') > 10 then
      raise exception 'Invalid AI review report';
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_report->'warnings') warning(value)
      where pg_catalog.jsonb_typeof(warning.value) <> 'string'
         or pg_catalog.char_length(warning.value #>> '{}') > 240
    ) then
      raise exception 'Invalid AI review warning';
    end if;

    v_agent := v_report->>'agent';
    v_result := v_report->>'status';
    v_data := v_report->'data';
    v_warnings := v_report->'warnings';

    insert into public.ai_reviews(task_id,agent,result,report)
    values (p_task_id,v_agent,v_result,pg_catalog.jsonb_build_object('data',v_data,'warnings',v_warnings));
  end loop;

  select coalesce(pg_catalog.max(version),0)+1 into v_version
  from public.ai_task_artifacts
  where ai_task_artifacts.task_id = p_task_id
    and artifact_type = 'maestro_analysis_plan';

  insert into public.ai_task_artifacts(
    task_id,artifact_type,version,schema_version,artifact,sha256,created_by
  ) values (
    p_task_id,'maestro_analysis_plan',v_version,1,p_artifact,v_sha256,p_actor_user_id
  ) returning id into v_artifact_id;

  update public.ai_tasks
  set status = p_status, updated_at = pg_catalog.now()
  where id = p_task_id
  returning * into v_task;

  insert into public.ai_audit_events(event_type,actor_user_id,metadata)
  values (
    'ai.analysis.completed',
    p_actor_user_id,
    pg_catalog.jsonb_build_object(
      'task_id',p_task_id,
      'artifact_id',v_artifact_id,
      'artifact_type','maestro_analysis_plan',
      'artifact_version',v_version,
      'artifact_sha256',v_sha256,
      'status',p_status,
      'review_count',pg_catalog.jsonb_array_length(p_artifact->'reports')
    )
  );

  return query select v_task.id,v_artifact_id,v_sha256,v_task.status;
end;
$record_analysis$;

revoke all on function public.record_ai_task_analysis(uuid,uuid,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.record_ai_task_analysis(uuid,uuid,text,jsonb,text) to service_role;

commit;
