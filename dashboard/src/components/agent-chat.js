import {el,setText} from './dom.js';
export function privateChat({load,save,clear}={}){
 let active=false,agent=null,seq=0,saving=false,pending=null;
 const title=el('h3',{text:'محادثة المشرف الخاصة'});
 const status=el('p',{class:'status',role:'status'});
 const history=el('div',{class:'agent-chat-history','aria-label':'سجل الرسائل'});
 const input=el('textarea',{rows:3,maxlength:2000,'aria-label':'رسالة المحادثة',placeholder:'اكتب رسالة للوكيل المختار...'});
 const submit=el('button',{type:'button',class:'btn gold',text:'حفظ الرسالة',disabled:true});
 const reload=el('button',{type:'button',class:'btn',text:'تحديث المحادثة'});
 const erase=el('button',{type:'button',class:'btn',text:'مسح المحادثة'});
 const panel=el('section',{class:'card private-chat',hidden:true},[title,el('p',{class:'hint',text:'مساحة خاصة بحساب المشرف والوكيل المختار. الاتصال بالوكيل لم يُفعّل؛ الرسائل تُحفظ فقط.'}),history,input,el('div',{class:'agent-actions'},[submit,reload,erase]),status]);
 function update(){submit.disabled=!active||saving||!agent||!input.value.trim()||!save;input.disabled=saving;erase.disabled=!active||saving||!clear;}
 function render(rows){
  history.replaceChildren();
  for(const row of rows||[])history.append(el('div',{class:'agent-chat-bubble'},[el('p',{text:row.text}),el('span',{class:'hint',text:'محفوظة ولم تُرسل · '+new Date(row.at).toLocaleString('ar-EG')})]));
  if(!rows?.length)history.append(el('p',{class:'hint',text:'لا رسائل محفوظة.'}));
 }
 async function refresh(){
  if(!active||!agent||!load||saving)return;
  const n=++seq,a=agent;
  try{const data=await load(a);if(!active||n!==seq||agent!==a)return;if(data.agent!==a||data.delivery!=='not_connected')throw Error('invalid');render(data.messages);setText(status,'');}
  catch{if(active&&n===seq){history.replaceChildren();setText(status,'تعذر قراءة المحادثة.');}}
 }
 input.addEventListener('input',()=>{if(pending?.text!==input.value.trim())pending=null;update();});
 reload.addEventListener('click',refresh);
 erase.addEventListener('click',async()=>{
  if(erase.disabled||!window.confirm('مسح جميع رسائلك المحفوظة مع هذا الوكيل؟'))return;
  const a=agent,n=++seq;saving=true;update();
  try{await clear(a);if(!active||seq!==n)return;pending=null;input.value='';render([]);setText(status,'تم مسح المحادثة.');}
  catch{if(active&&seq===n)setText(status,'لم يتأكد المسح.');}
  finally{if(active&&seq===n){saving=false;update();}}
 });
 submit.addEventListener('click',async()=>{
  if(submit.disabled)return;
  const n=++seq,a=agent;
  if(!pending)pending={id:crypto.randomUUID(),text:input.value.trim()};
  const msg=pending;saving=true;update();
  try{await save(a,msg);if(!active||n!==seq)return;input.value='';pending=null;saving=false;update();await refresh();if(active&&agent===a&&seq===n+1)setText(status,'تم الحفظ فقط، لم تُرسل إلى الوكيل.');}
  catch(e){if(active&&n===seq){setText(status,e.message||'تعذر تأكيد الحفظ؛ يمكنك إعادة المحاولة.');}}
  finally{if(active&&agent===a&&n===seq){saving=false;update();}}
 });
 function reset(){seq++;saving=false;pending=null;input.value='';history.replaceChildren();setText(status,'');update();}
 return {el:panel,select(a,name){if(agent===a)return;reset();agent=a;setText(title,'محادثة خاصة · '+name);update();if(active)refresh();},setActive(v){active=Boolean(v);panel.hidden=!active;reset();if(active)refresh();}};
}
