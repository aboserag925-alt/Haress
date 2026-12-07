// Private inbox: server selects the object from the authenticated supervisor ID.
// This stage stores requests only; it does not dispatch them to an agent.
import {jsonResponse} from './admin-api.js';
const agents=new Set(['supervisor','content','developer','security','ux','verifier','hermes','crewai','opencode']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT=40;
async function boundedJson(request){
 const reader=request.body?.getReader();if(!reader)throw Error('body');
 const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>12000){await reader.cancel();throw Error('size');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 return JSON.parse(new TextDecoder().decode(bytes));
}
function validMessage(input){
 return input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).sort().join(',')==='id,text'&&typeof input.id==='string'&&uuid.test(input.id)&&typeof input.text==='string'&&input.text.trim().length>0&&input.text.length<=2000;
}
export class AgentChat {
 constructor(state){this.state=state;}
 async fetch(request){
  const agent=new URL(request.url).searchParams.get('agent');
  if(!agents.has(agent))return jsonResponse(400,{error:'وكيل غير صالح.'});
  const key='chat:'+agent;
  if(request.method==='GET')return jsonResponse(200,{agent,messages:await this.state.storage.get(key)||[],delivery:'not_connected'});
  if(request.method==='DELETE'){await this.state.storage.delete(key);return jsonResponse(200,{cleared:true});}
  if(request.method!=='POST')return jsonResponse(405,{error:'طريقة غير مدعومة.'});
  let input;try{input=await boundedJson(request);}catch{return jsonResponse(400,{error:'رسالة غير صالحة.'});}
  if(!validMessage(input))return jsonResponse(400,{error:'رسالة غير صالحة.'});
  return this.state.storage.transaction(async tx=>{
   const rows=await tx.get(key)||[];
   const old=rows.find(x=>x.id===input.id);
   if(old)return old.text===input.text.trim()?jsonResponse(200,{message:old,delivery:'not_connected'}):jsonResponse(409,{error:'معرّف رسالة مستخدم.'});
   if(rows.length>=LIMIT)return jsonResponse(409,{error:'بلغت المحادثة حد الحفظ في هذه النسخة.'});
   const message={id:input.id,text:input.text.trim(),role:'supervisor',state:'saved_not_dispatched',at:new Date().toISOString()};
   await tx.put(key,[...rows,message]);
   return jsonResponse(201,{message,delivery:'not_connected'});
  });
 }
}
export async function agentChatRoute(request,access,env){
 if(!['GET','POST','DELETE'].includes(request.method))return jsonResponse(405,{error:'طريقة غير مدعومة.'});
 const user=await access.authenticateAdmin(request);
 if(!user||typeof user.id!=='string'||!uuid.test(user.id))return jsonResponse(403,{error:'للمشرفين المصرح لهم فقط.'});
 if(!env?.AGENT_CHAT)return jsonResponse(503,{error:'خدمة المحادثات غير مهيأة.'});
 const query=new URL(request.url).searchParams;
 const agent=query.get('agent');
 if(!agents.has(agent)||[...query.keys()].some(k=>k!=='agent')||query.getAll('agent').length!==1)return jsonResponse(400,{error:'وكيل غير صالح.'});
 const stub=env.AGENT_CHAT.get(env.AGENT_CHAT.idFromName(user.id.toLowerCase()));
 const target='https://agent-chat/thread?agent='+agent;
 if(request.method==='GET')return stub.fetch(target);
 if(request.method==='DELETE')return stub.fetch(target,{method:'DELETE'});
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return jsonResponse(415,{error:'أرسل الرسالة بصيغة JSON.'});
 let input;try{input=await boundedJson(request);}catch{return jsonResponse(400,{error:'رسالة غير صالحة.'});}
 if(!validMessage(input))return jsonResponse(400,{error:'رسالة غير صالحة.'});
 return stub.fetch(target,{method:'POST',body:JSON.stringify({id:input.id,text:input.text})});
}
