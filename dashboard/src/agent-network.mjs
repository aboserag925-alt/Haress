import {agents} from './agent-directory.mjs';
export const layout=Object.freeze([
 ['supervisor',50,50],['content',17,15],['developer',50,15],['security',83,15],
 ['ux',17,50],['verifier',83,50],['hermes',17,85],['crewai',50,85],['opencode',83,85]
].map(([id,x,y])=>Object.freeze({id,x,y})));
export function nodeState(id,snapshot){
 const a=agents.find(a=>a.id===id);
 if(!a)return {tone:'unknown',label:'غير معروف'};
 if(a.group==='runtime'){
  const state=snapshot?.runtime?.[id]?.state;
  const labels={gateway_running:['ready','البوابة تعمل'],lab_ready:['ready','المختبر جاهز'],installed:['unknown','مثبت فقط'],gateway_stopped:['warning','البوابة متوقفة'],lab_unavailable:['warning','المختبر غير جاهز'],unavailable:['warning','غير متاح'],stale:['warning','رصد قديم'],not_configured:['unknown','غير مهيأ — لا يوجد عنوان مراقبة']};
  const [tone,label]=Object.hasOwn(labels,state)?labels[state]:['unknown','غير متحقق'];
  return {tone,label};
 }
 const result=snapshot?.reviews?.[id]?.result;
 const labels={PASS:['ready','آخر مراجعة ناجحة'],FAIL:['warning','آخر مراجعة فشلت'],NEEDS_REVIEW:['warning','يحتاج مراجعة'],BLOCKED:['warning','مراجعة محظورة']};
 const [tone,label]=Object.hasOwn(labels,result)?labels[result]:['unknown','لا مراجعة موثقة'];
 return {tone,label};
}
