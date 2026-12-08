export const stages=[
 {id:'proposed',label:'مقترحة',statuses:['PROPOSED','ANALYZED','PLANNED']},
 {id:'review',label:'مراجعة واعتماد',statuses:['WAITING_APPROVAL','READY_FOR_REVIEW']},
 {id:'execution',label:'معتمدة أو قيد العمل',statuses:['APPROVED','IMPLEMENTING','TESTING','VERIFYING','HUMAN_APPROVED']},
 {id:'done',label:'مدمجة',statuses:['MERGED']},
 {id:'failed',label:'فاشلة أو مرفوضة',statuses:['FAILED','REJECTED']}
];
export function taskMetrics(snapshot){
 if(!snapshot||!Array.isArray(snapshot.tasks))return null;
 const rows=snapshot.tasks;
 return {total:rows.length,stages:stages.map(s=>({...s,count:rows.filter(r=>s.statuses.includes(r.status)).length})),other:rows.filter(r=>!stages.some(s=>s.statuses.includes(r.status))).length};
}
export function linePoints(points){
 const data=(Array.isArray(points)?points:[]).filter(p=>typeof p?.day==='string'&&p.hits!==null&&p.hits!==undefined&&p.hits!==''&&Number.isFinite(Number(p.hits))&&Number(p.hits)>=0);
 const max=Math.max(1,...data.map(p=>Number(p.hits)));
 return data.map((p,i)=>({day:p.day,hits:Number(p.hits),x:data.length===1?160:12+i*296/(data.length-1),y:108-96*Number(p.hits)/max}));
}
