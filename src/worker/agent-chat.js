// Private inbox: server selects the object from the authenticated supervisor ID.
// Every message is stored first, then pushed to that agent's own webhook when one is configured
// (AGENT_<NAME>_CHAT_WEBHOOK, https only). The delivery state is kept with the message, so a failed
// push stays visible in the thread and is retried by sending the same message id again.
// Without a webhook the message is stored and reported as not_connected; nothing pretends to be sent.
//
// Each message lives under its own key and a message id maps to that key, so no write ever rewrites
// the whole thread. Two sends, or a retry that overlaps a new message, therefore cannot drop each
// other: the webhook call is awaited between writes, and a Durable Object delivers other requests
// while that call is in flight. A thread-wide snapshot written after the call would be stale.
import {jsonResponse} from './admin-api.js';
const agents=new Set(['supervisor','content','developer','security','ux','verifier','hermes','crewai','opencode']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT=40;
const encoder=new TextEncoder();
const rowsOf=value=>Array.isArray(value)?value:[];
// A thread stored before per-message keys is one array under `chat:<agent>`. It is still read and
// cleared so an existing conversation does not disappear, and new messages never write to it.
const legacyKey=agent=>'chat:'+agent;
const threadPrefix=agent=>'chat:'+agent+':';
const idPrefix=agent=>'chatid:'+agent+':';
const messageKey=(agent,createdAt,id)=>threadPrefix(agent)+createdAt+':'+id;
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
function webhookFor(env,agent){
 const name='AGENT_'+agent.toUpperCase()+'_CHAT_WEBHOOK';
 const raw=env&&typeof env[name]==='string'?env[name].trim():'';
 if(!raw)return null;
 try{const url=new URL(raw);return url.protocol==='https:'?url:null;}catch{return null;}
}
async function sign(secret,body){
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=await crypto.subtle.sign('HMAC',key,encoder.encode(body));
 return Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,'0')).join('');
}
async function dispatch(env,agent,message){
 const target=webhookFor(env,agent);
 if(!target)return {state:'saved_not_dispatched',delivery:'not_connected'};
 const body=JSON.stringify({agent,from:'supervisor',message});
 const headers={'Content-Type':'application/json'};
 const secret=env&&typeof env.AGENT_CHAT_DELIVERY_SECRET==='string'?env.AGENT_CHAT_DELIVERY_SECRET:'';
 if(secret.length>=32)headers['x-haress-signature']=await sign(secret,body);
 try{
  const response=await fetch(target.href,{method:'POST',headers,body,signal:AbortSignal.timeout(8000)});
  return response.ok?{state:'delivered',delivery:'delivered'}:{state:'delivery_failed',delivery:'delivery_failed'};
 }catch{
  return {state:'delivery_failed',delivery:'delivery_failed'};
 }
}
export class AgentChat {
 constructor(state,env){this.state=state;this.env=env||{};}
 async thread(agent){
  const stored=await this.state.storage.list({prefix:threadPrefix(agent)});
  const rows=[...stored.values()];
  const legacy=rowsOf(await this.state.storage.get(legacyKey(agent)));
  if(!legacy.length)return rows;
  return [...legacy,...rows].sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||'')));
 }
 async fetch(request){
  const agent=new URL(request.url).searchParams.get('agent');
  if(!agents.has(agent))return jsonResponse(400,{error:'وكيل غير صالح.'});
  const connected=webhookFor(this.env,agent)?'connected':'not_connected';
  if(request.method==='GET')return jsonResponse(200,{agent,messages:await this.thread(agent),delivery:connected});
  if(request.method==='DELETE'){
   const keys=[...(await this.state.storage.list({prefix:threadPrefix(agent)})).keys(),...(await this.state.storage.list({prefix:idPrefix(agent)})).keys(),legacyKey(agent)];
   await this.state.storage.delete(keys);
   return jsonResponse(200,{cleared:true});
  }
  if(request.method!=='POST')return jsonResponse(405,{error:'طريقة غير مدعومة.'});
  let input;try{input=await boundedJson(request);}catch{return jsonResponse(400,{error:'رسالة غير صالحة.'});}
  if(!validMessage(input))return jsonResponse(400,{error:'رسالة غير صالحة.'});
  const text=input.text.trim();
  const storedKey=await this.state.storage.get(idPrefix(agent)+input.id);
  const existing=typeof storedKey==='string'?await this.state.storage.get(storedKey):null;
  if(storedKey&&(!existing||typeof existing!=='object'))return jsonResponse(409,{error:'الرسالة لم تعد موجودة في المحادثة.'});
  if(existing){
   if(existing.text!==text)return jsonResponse(409,{error:'معرّف رسالة مستخدم.'});
   if(existing.state==='delivered')return jsonResponse(200,{message:existing,delivery:'delivered'});
   // A claim older than a minute means the previous attempt died mid-flight; retrying it is safe
   // because the claim was already recorded before any send happened.
   const claimed=Date.parse(existing.updatedAt||existing.createdAt||'')||0;
   if(existing.state==='dispatching'&&Date.now()-claimed<60000)return jsonResponse(200,{message:existing,delivery:'dispatching'});
   const retry={...existing,state:'dispatching',delivery:'dispatching',attempts:(existing.attempts||1)+1,updatedAt:new Date().toISOString()};
   await this.state.storage.put(storedKey,retry);
   const outcome=await dispatch(this.env,agent,existing);
   // Only this message's key is written, so a message that arrived during the push is untouched.
   const settled={...retry,...outcome,updatedAt:new Date().toISOString()};
   await this.state.storage.put(storedKey,settled);
   return jsonResponse(200,{message:settled,delivery:settled.delivery});
  }
  const count=(await this.state.storage.list({prefix:threadPrefix(agent)})).size+rowsOf(await this.state.storage.get(legacyKey(agent))).length;
  if(count>=LIMIT)return jsonResponse(409,{error:'بلغت المحادثة حد الحفظ في هذه النسخة.'});
  const createdAt=new Date().toISOString();
  const key=messageKey(agent,createdAt,input.id);
  // Claim the message before sending: if the write or the send dies half way, the stored claim stops
  // the next attempt from dispatching the same message a second time.
  const message={id:input.id,text,role:'supervisor',createdAt,updatedAt:createdAt,attempts:1,state:'dispatching',delivery:'dispatching'};
  // One atomic multi-key write stores the message and points its id at it.
  await this.state.storage.put({[key]:message,[idPrefix(agent)+input.id]:key});
  const outcome=await dispatch(this.env,agent,{id:input.id,text,createdAt});
  const settled={...message,...outcome,updatedAt:new Date().toISOString()};
  await this.state.storage.put(key,settled);
  return jsonResponse(201,{message:settled,delivery:settled.delivery});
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
