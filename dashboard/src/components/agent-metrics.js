import {el,setText} from './dom.js';
import {taskMetrics} from '../agent-metrics.mjs';
export function metricsPanel(onFilter){
 const total=el('strong',{class:'chart-total',text:'—'});
 const summary=el('div',{class:'agent-metric-bars'});
 const flow=el('div',{class:'agent-flow'});
 const nodes=[['طلب المهمة','proposed'],['المراجعة والاعتماد','review'],['التنفيذ والتحقق','execution'],['الدمج','done']];
 for(const [label,id] of nodes){
  if(flow.childNodes.length)flow.append(el('span',{class:'agent-flow-line','aria-hidden':'true'}));
  const b=el('button',{type:'button',class:'btn agent-flow-node',text:label});b.addEventListener('click',()=>onFilter(id));flow.append(b);
 }
 const panel=el('section',{class:'card agent-metrics'},[el('div',{class:'card-head'},[el('h3',{text:'تحليل المهام'}),total]),el('p',{class:'hint',text:'توزيع أحدث 30 مهمة كحد أقصى، وليس إجمالي تاريخ المشروع.'}),summary,el('h3',{text:'مسار العمل'}),el('p',{class:'hint',text:'مخطط توضيحي للمراحل؛ اضغط لتصفية السجل، وليس لتنفيذ المهام.'}),flow]);
 return {el:panel,update(snapshot){
 const m=taskMetrics(snapshot);summary.replaceChildren();setText(total,m?String(m.total):'—');
 if(!m){summary.append(el('p',{class:'hint',text:'لا توجد بيانات متحققة للرسم.'}));return;}
 if(!m.total){summary.append(el('p',{class:'hint',text:'لا مهام في السجل المقروء.'}));return;}
 for(const s of m.stages){
  const meter=el('meter',{min:0,max:m.total,value:s.count,'aria-label':s.label});
  const b=el('button',{type:'button',class:'agent-metric-row'},[el('span',{text:s.label}),meter,el('strong',{text:String(s.count)})]);b.addEventListener('click',()=>onFilter(s.id));summary.append(b);
 }
 if(m.other)summary.append(el('p',{class:'hint',text:'حالات أخرى: '+m.other}));
 }};
}
