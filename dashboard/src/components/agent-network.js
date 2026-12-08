import {el,setText} from './dom.js';
import {agents} from '../agent-directory.mjs';
import {layout,nodeState} from '../agent-network.mjs';
export function networkPanel(select){
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','network-lines');
 const canvas=el('div',{class:'network-canvas',dir:'ltr'},[svg]);
 const nodes=new Map();
 for(const pos of layout){
  const a=agents.find(x=>x.id===pos.id);
  if(pos.id!=='supervisor'){
   const line=document.createElementNS(ns,'line');
   for(const [key,value] of Object.entries({x1:50,y1:50,x2:pos.x,y2:pos.y,'data-link':pos.id}))line.setAttribute(key,value);
   svg.append(line);
  }
  const state=el('span',{class:'network-state',text:'غير متحقق'});
  const b=el('button',{type:'button',class:'network-node',dir:'rtl','aria-label':'اختيار '+a.name,'aria-pressed':'false'},[
    el('span',{class:'network-mark',text:a.mark,'aria-hidden':'true'}),el('strong',{text:a.name}),state
  ]);
  b.style.left=pos.x+'%';b.style.top=pos.y+'%';b.dataset.agent=a.id;
  b.addEventListener('click',()=>select(a.id));canvas.append(b);nodes.set(a.id,{b,state});
 }
 const panel=el('section',{class:'card network-panel'},[
  el('h3',{text:'شبكة قيادة الوكلاء'}),el('p',{class:'hint',text:'خريطة تنظيمية تفاعلية. الخطوط تمثل توزيع الأدوار المقترح، لا اتصالات تنفيذ مباشرة.'}),canvas,
  el('p',{class:'hint network-legend',text:'الأخضر: جاهزية أو نتيجة مراجعة موثقة · الذهبي/الوردي: يحتاج انتباهًا · الرمادي: غير متحقق'})
 ]);
 return {el:panel,update(snapshot,selected){
  for(const [id,{b,state}] of nodes){
   const s=nodeState(id,snapshot);b.dataset.tone=s.tone;setText(state,s.label);b.setAttribute('aria-pressed',String(id===selected));
  }
  for(const line of svg.children)line.classList.toggle('network-selected',line.dataset.link===selected);
 }};
}
