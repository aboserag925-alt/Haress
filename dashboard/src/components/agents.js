import { el, setText } from './dom.js';
import { networkPanel } from './agent-network.js';
import { metricsPanel } from './agent-metrics.js';
import { stages } from '../agent-metrics.mjs';
import { privateChat } from './agent-chat.js';
import { agentAlerts } from '../agent-alerts.mjs';
import { reviewPanel } from './task-review.js';
import { agents, filterAgents, taskDraft } from '../agent-directory.mjs';

export function agentCenter({diagnosticTicket,proposeTask,taskDetail,chat,saveChat,clearChat} = {}) {
  let group = 'all', selected = agents[0].id, active = false, generation = 0, snapshot = null, submitting = false, session = 0;
  const search = el('input',{type:'search',placeholder:'ابحث عن وكيل...', 'aria-label':'البحث عن وكيل',maxlength:100});
  const cards = el('div',{class:'agent-cards'});
  const connection = el('span',{class:'chip',text:'لم تُقرأ سجلات الوكلاء بعد'});
  const review=reviewPanel(taskDetail);
  const chatPanel=privateChat({load:chat,save:saveChat,clear:clearChat});
  const taskList = el('div',{class:'agent-task-list'});
  let taskFilter='all';
  const filterLabel=el('span',{class:'hint',text:'جميع المهام'});
  const resetFilter=el('button',{type:'button',class:'btn',text:'عرض الجميع'});
  resetFilter.addEventListener('click',()=>{taskFilter='all';setText(filterLabel,'جميع المهام');drawTasks();});
  const network=networkPanel(id=>{if(!active)return;if(selected!==id){selected=id;reset();}group='all';search.value='';draw();});
  const metrics=metricsPanel(id=>{taskFilter=id;setText(filterLabel,stages.find(x=>x.id===id)?.label||'جميع المهام');drawTasks();});

  const diagChoice=el('select',{'aria-label':'نوع الفحص المحلي'},[el('option',{value:'research-check',text:'فحص سراج'}),el('option',{value:'creative-check',text:'فحص عمر'})]);
  const diagConfirm=el('input',{type:'checkbox'});
  const diagIssue=el('button',{type:'button',class:'btn',text:'إصدار طلب فحص موقّع',disabled:true});
  const diagText=el('textarea',{readonly:true,rows:3,'aria-label':'طلب الفحص الموقّع',hidden:true});
  const diagMsg=el('p',{class:'hint',role:'status'});
  let diagBusy=false,diagEpoch=0;
  const diagPanel=el('div',{hidden:true},[el('h3',{text:'طلب فحص محلي آمن'}),diagChoice,el('label',{class:'field'},[diagConfirm,'أوافق على إصدار طلب فحص محدد للقبول اليدوي على سراج.']),diagIssue,diagText,diagMsg]);
  function clearDiagnostic(){diagEpoch++;diagBusy=false;diagConfirm.checked=false;diagText.value='';diagText.hidden=true;setText(diagMsg,'');diagIssue.disabled=true;}
  function syncDiagnostic(){
    const allowed=active&&snapshot?.diagnosticsAvailable===true&&typeof diagnosticTicket==='function';
    if(!allowed){clearDiagnostic();diagPanel.hidden=true;return;}
    diagPanel.hidden=false;diagIssue.disabled=diagBusy||!diagConfirm.checked;
  }
  diagConfirm.addEventListener('change',syncDiagnostic);
  diagChoice.addEventListener('change',()=>{clearDiagnostic();syncDiagnostic();});
  diagIssue.addEventListener('click',async()=>{
    if(diagIssue.disabled||!active||snapshot?.diagnosticsAvailable!==true)return;
    const epoch=++diagEpoch;diagBusy=true;diagConfirm.checked=false;diagText.value='';diagText.hidden=true;syncDiagnostic();
    try{
      const ticket=await diagnosticTicket(diagChoice.value);
      if(!active||epoch!==diagEpoch||snapshot?.diagnosticsAvailable!==true)return;
      diagText.value=JSON.stringify(ticket);diagText.hidden=false;
      setText(diagMsg,'صالح لخمس دقائق. لم يُرسل أو يُنفذ؛ يحتاج قبولًا محليًا.');
    }catch{if(active&&epoch===diagEpoch)setText(diagMsg,'تعذر تأكيد إصدار الطلب.');}
    finally{if(epoch===diagEpoch){diagBusy=false;syncDiagnostic();}}
  });
  const queueStatus=el('p',{class:'hint',text:'اتصال مركز القيادة المحلي غير متحقق.'});
  const queueCounts=el('div',{class:'agent-actions'});
  const workerCounts=el('div',{class:'worker-counts'});
  const queuePanel=el('section',{class:'card','aria-label':'مركز القيادة المحلي'},[
    el('h3',{text:'مركز القيادة المحلي — عمر وسراج'}),
    queueStatus,queueCounts,workerCounts,diagPanel,
    el('p',{class:'hint',text:'هذه أعداد الطابور المحلي، منفصلة عن مهام المنصة. لا تثبت أن عمر متصل الآن، ولا تسمح بتنفيذ أو إرسال أوامر.'})
  ]);
  function drawQueue(){
    syncDiagnostic();
    queueCounts.replaceChildren();workerCounts.replaceChildren();
    const r=snapshot?.runtime?.center;
    const labels={queue_ready:'طابور سراج متاح',queue_unavailable:'الطابور غير متاح',stale:'الرصد قديم',unknown:'الحالة غير مؤكدة'};
    setText(queueStatus,r?(labels[r.state]||'غير متحقق')+' · '+displayTime(r.observedAt):'اتصال مركز القيادة المحلي غير متحقق.');
    if(r?.state!=='queue_ready'||!r.counts)return;
    for(const [id,label] of [['seragg','سراج · Ubuntu'],['omaar','عمر · Windows']]){
      const c=r.workers?.[id];
      if(!c||!['done','failed','queued','running'].every(k=>Number.isSafeInteger(c[k])&&c[k]>=0))continue;
      const sum=c.done+c.failed+c.queued+c.running;
      const bar=el('meter',{min:0,max:Math.max(1,sum),value:c.done,'aria-label':'المهام المكتملة '+label});
      workerCounts.append(el('div',{class:'worker-count-card'},[el('strong',{text:label}),el('span',{text:c.done+' / '+sum+' مكتملة'}),bar,el('span',{class:'hint',text:'معلقة: '+c.queued+' · قيد التنفيذ: '+c.running+' · فاشلة: '+c.failed})]));
    }
    for(const [key,label] of [['queued','معلقة'],['running','قيد التنفيذ'],['done','مكتملة'],['failed','فاشلة']]){
      if(Number.isSafeInteger(r.counts[key])&&r.counts[key]>=0)queueCounts.append(el('span',{class:'chip',text:label+': '+r.counts[key]}));
    }
  }
  const alertList=el('div',{class:'agent-alert-list'});
  const alertCount=el('span',{class:'chip',text:'—'});
  const alertPanel=el('details',{class:'card agent-alert-panel'},[
    el('summary',{},[el('span',{text:'التنبيهات والمتابعة'}),alertCount]),alertList
  ]);
  function drawAlerts(){
    const alerts=agentAlerts(snapshot);
    setText(alertCount,String(alerts.length));
    alertList.replaceChildren();
    if(!alerts.length)alertList.append(el('p',{class:'hint',text:'لا تنبيهات في السجلات المقروءة.'}));
    for(const a of alerts){
      const row=el('div',{class:'agent-alert-row','data-kind':a.kind},[
        el('span',{class:'agent-alert-dot','aria-hidden':'true'}),
        el('div',{},[el('strong',{text:a.title}),el('p',{class:'hint',text:a.detail})])
      ]);
      if(a.taskId&&taskDetail){const b=el('button',{type:'button',class:'btn',text:'مراجعة'});b.addEventListener('click',()=>review.open(a.taskId));row.append(b);}
      alertList.append(row);
    }
  }
  const resultLabels={PASS:'اجتاز آخر مراجعة',FAIL:'فشل آخر مراجعة',NEEDS_REVIEW:'يحتاج مراجعة',BLOCKED:'موقوف في آخر مراجعة'};
  const statusLabels={WAITING_APPROVAL:'بانتظار الاعتماد',READY_FOR_REVIEW:'جاهز للمراجعة',PROPOSED:'مقترحة',ANALYZED:'تم التحليل',PLANNED:'تم التخطيط',APPROVED:'معتمدة',IMPLEMENTING:'قيد التنفيذ',TESTING:'قيد الاختبار',VERIFYING:'قيد التحقق',HUMAN_APPROVED:'اعتماد بشري',MERGED:'مدمجة',FAILED:'فشلت',REJECTED:'مرفوضة'};
  function runtimeLabel(r){if(!r)return 'الاتصال غير متحقق';const names={gateway_running:'بوابة الوكيل تعمل',gateway_stopped:'البوابة متوقفة',lab_ready:'بيئة المختبر جاهزة — ليس تنفيذًا',lab_unavailable:'بيئة المختبر غير جاهزة',installed:'مثبت — الاستجابة غير متحققة',unavailable:'غير متاح',stale:'آخر رصد قديم',unknown:'الحالة غير مؤكدة',not_configured:'غير مهيأ — لا يوجد عنوان مراقبة'};return (names[r.state]||'غير متحقق')+' · '+displayTime(r.observedAt);}
  function displayTime(v){const d=new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString('ar-EG'):'—';}
  function drawTasks(){
    taskList.replaceChildren();
    if(!snapshot){taskList.append(el('p',{class:'hint',text:'سجل المهام غير متاح الآن.'}));return;}
    const rows=(Array.isArray(snapshot.tasks)?snapshot.tasks:[]).filter(r=>taskFilter==='all'||stages.find(s=>s.id===taskFilter)?.statuses.includes(r.status));
    if(!rows.length){taskList.append(el('p',{class:'hint',text:'لا توجد مهام في السجل المقروء.'}));return;}
    for(const row of rows){
      const meta=el('div',{class:'agent-task-row'},[el('span',{text:row.title||String(row.id||'').slice(0,8)}),el('strong',{text:statusLabels[row.status]||'غير معروفة'}),el('span',{class:'hint',text:displayTime(row.updatedAt)})]);
      const details=el('details',{class:'agent-task-details'},[el('summary',{text:'تفاصيل المهمة'}),el('p',{text:row.description||'لا وصف مسجل.'}),el('p',{class:'hint',text:'المعرّف: '+row.id+' · المخاطر: '+row.risk+' · '+(row.tainted?'غير موثوقة للتنفيذ':'تحتاج مراجعة مسار الاعتماد')})]);
      const open=el('button',{type:'button',class:'btn',text:'سجل المراجعة والقرارات',disabled:!taskDetail});
      open.addEventListener('click',()=>review.open(row.id));
      taskList.append(el('div',{},[meta,details,open]));
    }
  }
  const detail = el('h3',{text:agents[0].name});
  const description = el('p',{class:'hint'});
  const task = el('textarea',{rows:4,maxlength:2000,placeholder:'اكتب المهمة التي تريد مراجعتها...', 'aria-label':'نص المهمة'});
  const preview = el('textarea',{rows:4,readonly:true,'aria-label':'مسودة المهمة'});
  const message = el('p',{class:'status',role:'status'});
  const copy = el('button',{type:'button',class:'btn gold',text:'إنشاء مسودة',disabled:true});
  const copyText = el('button',{type:'button',class:'btn',text:'نسخ المسودة',disabled:true});
  const submit=el('button',{type:'button',class:'btn',text:'تسجيل طلب للمراجعة',disabled:true});
  const confirm=el('input',{type:'checkbox'});
  const consent=el('label',{class:'agent-confirm'},[confirm,el('span',{text:'أوافق على تسجيل طلب مراجعة فقط، وليس تنفيذ المهمة.'})]);
  const canSubmit=()=>active&&!submitting&&Boolean(proposeTask)&&Boolean(preview.value)&&agents.find(a=>a.id===selected)?.group==='workflow'&&confirm.checked;
  function updateSubmit(){submit.disabled=!canSubmit();}
  confirm.addEventListener('change',updateSubmit);
  submit.addEventListener('click',async()=>{
    if(!canSubmit())return;
    const epoch=session, a=agents.find(x=>x.id===selected), text=task.value.trim();
    submitting=true;updateSubmit();
    try{
      const response=await proposeTask({agent:a.id,title:text.slice(0,120),description:text});
      if(!active||session!==epoch)return;
      reset();setText(message,'تم تسجيل طلب مراجعة '+String(response.id).slice(0,8)+' — لم يبدأ التنفيذ.');
    }catch{if(active&&session===epoch){confirm.checked=false;setText(message,'لم يتأكد التسجيل. راجع السجل قبل إعادة المحاولة.');}}
    finally{if(session===epoch){submitting=false;updateSubmit();}}
  });
  const filters = [['all','الجميع'],['workflow','أدوار المنصة'],['runtime','الوكلاء المحليون']].map(([id,label]) => {
    const b=el('button',{type:'button',class:'seg',text:label,'aria-pressed':String(id===group)});
    b.addEventListener('click',()=>{group=id;draw();});
    return {id,b};
  });
  const reset = () => {task.value='';preview.value='';copy.disabled=true;copyText.disabled=true;confirm.checked=false;updateSubmit();setText(message,'');};
  function draw() {
    filters.forEach(({id,b})=>b.setAttribute('aria-pressed',String(group===id)));
    cards.replaceChildren();
    const list = filterAgents(group,search.value);
    if (!list.length) cards.append(el('p',{class:'hint',text:'لا توجد نتائج مطابقة.'}));
    for (const a of list) {
      const b=el('button',{class:'agent-tile',type:'button','aria-pressed':String(a.id===selected)},[
        el('span',{class:'agent-mark',text:a.mark,'aria-hidden':'true'}),
        el('span',{class:'agent-name',text:a.name}),
        el('span',{class:'agent-state',text:runtimeLabel(snapshot?.runtime?.[a.id])}),
        el('span',{class:'agent-state',text:snapshot?.reviews?.[a.id]?(resultLabels[snapshot.reviews[a.id].result]||'مراجعة غير معروفة')+' · '+displayTime(snapshot.reviews[a.id].at):'لا مراجعة موثقة في السجل المقروء'})
      ]);
      b.addEventListener('click',()=>{if(selected!==a.id){selected=a.id;reset();}draw();});
      cards.append(b);
    }
    const a=agents.find(x=>x.id===selected);
    setText(detail,a.name);setText(description,a.description);chatPanel.select(a.id,a.name);network.update(snapshot,selected);
  }
  search.addEventListener('input',draw);
  task.addEventListener('input',()=>{copy.disabled=!active||!taskDraft(selected,task.value);preview.value='';copyText.disabled=true;confirm.checked=false;updateSubmit();setText(message,'');});
  copy.addEventListener('click',()=>{if(!active)return;preview.value=taskDraft(selected,task.value);copyText.disabled=!preview.value;confirm.checked=false;updateSubmit();setText(message,'مسودة محلية فقط — لم تُرسل إلى الوكيل.');});
  copyText.addEventListener('click',async()=>{if(!active||!preview.value)return;try{await navigator.clipboard.writeText(preview.value);setText(message,'تم نسخ المسودة.');}catch{preview.select();setText(message,'حدد النص وانسخه يدويًا.');}});
  const panel=el('section',{class:'card agent-center','aria-label':'مركز قيادة الوكلاء'},[
    el('div',{class:'agent-header'},[el('div',{},[el('p',{class:'agent-overline',text:'HA RESS · AGENT WORKSPACE'.replace('HA RESS','HARESS')}),el('h2',{text:'مركز قيادة الوكلاء'}),el('p',{class:'hint',text:'اختر الوكيل، وحدد المهمة، وراجع المسودة قبل التنفيذ.'})]),connection]),
    el('div',{class:'agent-toolbar'},[el('div',{class:'segmented',role:'group','aria-label':'تصفية الوكلاء'},filters.map(x=>x.b)),search]),
    alertPanel,queuePanel,network.el,metrics.el,cards,
    el('div',{class:'agent-workbench'},[el('div',{},[detail,description,el('label',{class:'field'},[el('span',{text:'المهمة المطلوبة'}),task]),el('div',{class:'agent-actions'},[copy])]),el('div',{},[el('label',{class:'field'},[el('span',{text:'معاينة المسودة'}),preview]),el('div',{class:'agent-actions'},[copyText,submit]),consent,message])]),
    chatPanel.el,el('h3',{text:'أحدث المهام المسجلة'}),el('div',{class:'agent-actions'},[filterLabel,resetFilter]),taskList,review.el,
    el('a',{href:'/admin',class:'link-quiet',text:'فتح الإدارة والموافقات المتاحة ↗'})
  ]);
  draw();drawTasks();drawAlerts();drawQueue();metrics.update(snapshot);
  return {el:panel,setActive(v){const next=Boolean(v);if(next===active)return;active=next;review.setActive(next);chatPanel.setActive(next);generation++;session++;submitting=false;if(!active){snapshot=null;taskFilter='all';setText(filterLabel,'جميع المهام');selected=agents[0].id;group='all';search.value='';reset();setText(connection,'لم تُقرأ سجلات الوكلاء بعد');draw();drawTasks();drawAlerts();drawQueue();metrics.update(snapshot);}},
    async refresh(load){if(!active)return;const seq=++generation;try{const data=await load();if(!active||seq!==generation)return;if(data?.source!=='ai_reviews_and_tasks')throw Error('Invalid source');snapshot=data;setText(connection,'آخر قراءة للسجلات: '+displayTime(data.asOf));}catch{if(!active||seq!==generation)return;snapshot=null;setText(connection,'تعذر قراءة السجلات');}draw();drawTasks();drawAlerts();drawQueue();metrics.update(snapshot);}
  };
}
