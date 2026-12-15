// Derived from the latest verified snapshot; not a push-delivery service.
export function agentAlerts(snapshot) {
 if(!snapshot)return [{kind:'unknown',title:'لا تتوفر بيانات حديثة',detail:'تعذر التحقق من السجلات أو الاتصال.'}];
 const alerts=[];
 const runtime=snapshot.runtime||{};
 for(const [id,name] of [['hermes','Hermes'],['crewai','CrewAI'],['opencode','OpenCode']]){
  const r=runtime[id];
  if(!r)alerts.push({kind:'unknown',title:name,detail:'لم تصل إشارة حالة موثقة.'});
  else if(['gateway_stopped','lab_unavailable','unavailable','stale','unknown'].includes(r.state)){
   const labels={gateway_stopped:'البوابة متوقفة',lab_unavailable:'بيئة المختبر غير جاهزة',unavailable:'البرنامج غير متاح',stale:'انتهت صلاحية آخر إشارة حالة',unknown:'تعذر التحقق من الحالة'};
   alerts.push({kind:'warning',title:name,detail:labels[r.state]});
  }
 }
 const center=runtime.center;
 if(!center)alerts.push({kind:'unknown',title:'مركز القيادة المحلي',detail:'لم تصل إشارة موثقة من الطابور المحلي.'});
 else if(center.state!=='queue_ready')alerts.push({kind:'warning',title:'مركز القيادة المحلي',detail:center.state==='stale'?'انتهت صلاحية رصد الطابور':'تعذر التحقق من جاهزية الطابور'});
 else if(Number.isSafeInteger(center.counts?.failed)&&center.counts.failed>0)alerts.push({kind:'warning',title:'مركز القيادة المحلي',detail:'مهام محلية فاشلة: '+center.counts.failed});
 for(const row of Array.isArray(snapshot.tasks)?snapshot.tasks:[]){
  if(['WAITING_APPROVAL','READY_FOR_REVIEW','FAILED'].includes(row.status)){
   const labels={WAITING_APPROVAL:'بانتظار مراجعة الاعتماد',READY_FOR_REVIEW:'جاهزة للمراجعة البشرية',FAILED:'فشلت المهمة'};
   alerts.push({kind:row.status==='FAILED'?'warning':'review',title:row.title||'مهمة '+String(row.id).slice(0,8),detail:labels[row.status],taskId:row.id});
  }
 }
 return alerts;
}
