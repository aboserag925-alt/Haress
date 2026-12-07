import { jsonResponse, readJsonBody } from './admin-api.js';
import { readHeartbeat } from './agent-heartbeat.js';
import { diagnosticTicket,diagnosticsAvailable } from './agent-diagnostic.js';

const agents = new Set(['supervisor','content','developer','security','ux','verifier','hermes','crewai','opencode']);
const results = new Set(['PASS','FAIL','NEEDS_REVIEW','BLOCKED']);
const statuses = new Set(['PROPOSED','ANALYZED','PLANNED','WAITING_APPROVAL','APPROVED','IMPLEMENTING','TESTING','VERIFYING','READY_FOR_REVIEW','HUMAN_APPROVED','MERGED','FAILED','REJECTED']);
const risks = new Set(['low','medium','high','critical']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function timestamp(v) {return typeof v==='string' && Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;}
const taskTypes = {supervisor:'product',content:'content',developer:'implementation',security:'security',ux:'ux',verifier:'implementation'};
export async function agentCenterRoute(request, access, env) {
  if(!['GET','POST'].includes(request.method))return jsonResponse(405,{error:'طريقة الطلب غير مدعومة.'},{Allow:'GET, POST'});
  const user=await access.authenticateAdmin(request);
  if(!user)return jsonResponse(403,{error:'هذه الصفحة للمشرفين المصرح لهم فقط.'});
  const query=new URL(request.url).searchParams;
  if(query.has('diagnostic')){
    if(query.get('diagnostic')!=='1'||query.size!==1)return jsonResponse(400,{error:'Invalid diagnostic request'});
    return diagnosticTicket(request,user,env);
  }
  const taskId=query.get('task');
  if(taskId!==null){
    if(request.method!=='GET'||!uuid.test(taskId))return jsonResponse(400,{error:'معرّف المهمة غير صالح.'});
    const [rows,reviews,decisions]=await Promise.all([
      access.service('/rest/v1/ai_tasks?select=id,title,description,status,risk,tainted,updated_at&id=eq.'+taskId+'&limit=1'),
      access.service('/rest/v1/ai_reviews?select=agent,result,report,created_at&task_id=eq.'+taskId+'&order=created_at.desc&limit=20'),
      access.service('/rest/v1/ai_approvals?select=action,decision,reason,created_at&task_id=eq.'+taskId+'&order=created_at.desc&limit=20')
    ]);
    if(!Array.isArray(rows)||!Array.isArray(reviews)||!Array.isArray(decisions))throw Error('Invalid detail data');
    const row=rows[0];
    if(!row||row.id!==taskId)return jsonResponse(404,{error:'المهمة غير موجودة.'});
    const text=(v,n)=>typeof v==='string'?v.slice(0,n):'';
    return jsonResponse(200,{task:{id:row.id,title:text(row.title,120),description:text(row.description,2000),status:statuses.has(row.status)?row.status:null,risk:risks.has(row.risk)?row.risk:null,tainted:row.tainted!==false,updatedAt:timestamp(row.updated_at)},
      reviews:reviews.filter(r=>r&&agents.has(r.agent)&&results.has(r.result)).slice(0,20).map(r=>({agent:r.agent,result:r.result,at:timestamp(r.created_at),warnings:Array.isArray(r.report?.warnings)?r.report.warnings.filter(x=>typeof x==='string').slice(0,10).map(x=>x.slice(0,240)):[]})),
      decisions:decisions.filter(r=>r&&['IMPLEMENT','MERGE'].includes(r.action)&&['APPROVED','REJECTED'].includes(r.decision)).slice(0,20).map(r=>({action:r.action,decision:r.decision,reason:text(r.reason,1000),at:timestamp(r.created_at)}))
    });
  }
  if(request.method==='POST'){
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return jsonResponse(415,{error:'أرسل بيانات المهمة بصيغة JSON.'});
    let input;
    try{input=await readJsonBody(request,12000,'الطلب أكبر من المسموح.');}catch(e){return jsonResponse(e.statusCode||400,{error:'بيانات المهمة غير صالحة.'});}
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['agent','title','description'].includes(k))||!Object.hasOwn(taskTypes,input.agent)||typeof input.title!=='string'||!input.title.trim()||input.title.length>120||typeof input.description!=='string'||!input.description.trim()||input.description.length>2000)return jsonResponse(400,{error:'تحقق من الوكيل وعنوان المهمة ووصفها.'});
    const rows=await access.service('/rest/v1/rpc/create_ai_task_with_audit',{method:'POST',body:JSON.stringify({
      p_suggestion_id:null,p_actor_user_id:user.id,p_source:'internal',p_task_type:taskTypes[input.agent],
      p_title:input.title.trim(),p_description:input.description.trim(),p_risk:'high',p_requires_approval:true,p_affected_areas:['agent-center',input.agent]
    })});
    const row=Array.isArray(rows)?rows[0]:null;
    if(!row||!uuid.test(row.id)||row.status!=='PROPOSED'||row.tainted!==true||row.approved!==false)throw Error('Invalid task creation result');
    return jsonResponse(201,{id:row.id,status:row.status,tainted:true,approved:false});
  }
  const [reviews,tasks]=await Promise.all([
    access.service('/rest/v1/ai_reviews?select=agent,result,created_at&order=created_at.desc&limit=100'),
    access.service('/rest/v1/ai_tasks?select=id,status,risk,updated_at,title,description,tainted&order=updated_at.desc&limit=30')
  ]);
  if(!Array.isArray(reviews)||!Array.isArray(tasks))throw Error('Invalid agent data');
  const latest={};
  for(const row of reviews){
    if(!row||!agents.has(row.agent)||!results.has(row.result)||!timestamp(row.created_at))continue;
    if(!latest[row.agent])latest[row.agent]={result:row.result,at:timestamp(row.created_at)};
  }
  return jsonResponse(200,{source:'ai_reviews_and_tasks',asOf:new Date().toISOString(),reviews:latest,tasks:tasks.filter(r=>r&&uuid.test(r.id)&&statuses.has(r.status)&&risks.has(r.risk)&&timestamp(r.updated_at)).slice(0,30).map(r=>({id:r.id,status:r.status,risk:r.risk,updatedAt:timestamp(r.updated_at),title:typeof r.title==='string'?r.title.slice(0,120):'',description:typeof r.description==='string'?r.description.slice(0,2000):'',tainted:r.tainted!==false})),runtime:await readHeartbeat(env),diagnosticsAvailable:diagnosticsAvailable(user,env),scope:'latest_records_only_not_live_connection'});
}
