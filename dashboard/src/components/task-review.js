import { el, setText } from './dom.js';
export function reviewPanel(load) {
  let sequence=0, active=false;
  const title=el('h3',{text:'مراجعة المهمة'});
  const content=el('div',{class:'review-content'});
  const close=el('button',{type:'button',class:'btn',text:'إغلاق التفاصيل'});
  const panel=el('section',{class:'card review-panel',hidden:true,'aria-label':'سجل مراجعة المهمة'},[el('div',{class:'agent-header'},[title,close]),content]);
  function clear(){sequence++;content.replaceChildren();panel.hidden=true;}
  close.addEventListener('click',clear);
  const status={PASS:'ناجح',FAIL:'فشل',NEEDS_REVIEW:'يحتاج مراجعة',BLOCKED:'محظور'};
  function stamp(v){return v?new Date(v).toLocaleString('ar-EG'):'—';}
  async function open(id){
    if(!active)return;
    const seq=++sequence;panel.hidden=false;setText(title,'مراجعة المهمة');content.replaceChildren(el('p',{role:'status',text:'جارٍ قراءة السجل...'}));
    try{
      const d=await load(id);
      if(!active||seq!==sequence)return;
      if(d?.task?.id!==id)throw Error('Unexpected task');
      const t=d.task;
      setText(title,t.title||'مراجعة المهمة');
      content.replaceChildren(el('p',{text:t.description||'لا وصف مسجل.'}),el('p',{class:'hint',text:'معرّف المهمة: '+id+' · الحالة: '+(t.status||'غير معروفة')+' · المخاطر: '+(t.risk||'غير معروفة')+' · '+stamp(t.updatedAt)}),
        el('h4',{text:'نتائج المراجعة'}));
      for(const r of d.reviews||[])content.append(el('div',{class:'agent-task-row'},[el('strong',{text:r.agent+' · '+(status[r.result]||'غير معروف')}),el('span',{class:'hint',text:stamp(r.at)}),...r.warnings.map(w=>el('p',{text:w}))]));
      if(!d.reviews?.length)content.append(el('p',{class:'hint',text:'لا توجد مراجعات مسجلة.'}));
      content.append(el('h4',{text:'سجل قرارات الاعتماد'}));
      for(const r of d.decisions||[])content.append(el('div',{class:'agent-task-row'},[el('strong',{text:(r.action==='IMPLEMENT'?'تنفيذ':'دمج')+' · '+(r.decision==='APPROVED'?'معتمد':'مرفوض')}),el('span',{class:'hint',text:stamp(r.at)}),el('p',{text:r.reason||'لا سبب مسجل.'})]));
      if(!d.decisions?.length)content.append(el('p',{class:'hint',text:'لا توجد قرارات اعتماد مسجلة.'}));
      content.append(el('p',{class:'hint',text:t.tainted?'المهمة غير مؤهلة للتنفيذ.':'الاعتماد التنفيذي يحتاج مراجعة الأدلة الكاملة؛ هذه الشاشة للقراءة فقط.'}));
    }catch{if(active&&seq===sequence)content.replaceChildren(el('p',{role:'status',text:'تعذر قراءة سجل المهمة.'}));}
  }
  return {el:panel,open,setActive(v){active=Boolean(v);if(!active)clear();}};
}
