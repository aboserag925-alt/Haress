// Only bounded health telemetry, never commands, credentials or arbitrary text.
const PATH='/api/agent-heartbeat';
const MAX_AGE=120000;
const encoder=new TextEncoder();
const config=Object.freeze({
 hermes:{key:'HERMES_HEARTBEAT_KEY',states:['gateway_running','gateway_stopped','unknown'],probe:'not_configured'},
 crewai:{key:'CREWAI_HEARTBEAT_KEY',states:['lab_ready','lab_unavailable','unknown'],probe:'not_configured'},
 opencode:{key:'OPENCODE_HEARTBEAT_KEY',states:['installed','unavailable','unknown'],probe:'not_configured'},
 center:{key:'CENTER_HEARTBEAT_KEY',states:['queue_ready','queue_unavailable','unknown'],probe:'not_configured'}
});
const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const countKeys=['done','failed','queued','running'];
function validCounts(c){
 return c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).sort().join(',')===countKeys.join(',')&&Object.values(c).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000);
}
// `allowUnconfigured` is for the probe's own rows only: an agent with no monitoring address is not
// down and not unknown, it is simply unwatched, and that state must never arrive over HTTP.
export function validateHeartbeat(body,now,{allowUnconfigured=false,maxAge=MAX_AGE}={}){
 if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(config,body.agent))return false;
 const center=body.agent==='center';
 const detailed=center&&Object.hasOwn(body,'workers');
 if(Object.keys(body).sort().join(',')!==(center?(detailed?'agent,counts,observedAt,state,workers':'agent,counts,observedAt,state'):'agent,observedAt,state'))return false;
 if(center){
  const c=body.counts;
  if(body.state==='queue_ready'){
   if(!validCounts(c))return false;
   if(detailed){
    const w=body.workers;
    if(!w||typeof w!=='object'||Array.isArray(w)||Object.keys(w).sort().join(',')!=='omaar,seragg'||!validCounts(w.omaar)||!validCounts(w.seragg))return false;
    if(!countKeys.every(k=>w.omaar[k]+w.seragg[k]===c[k]))return false;
   }
  }else if(c!==null||(detailed&&body.workers!==null))return false;
 }
 const states=config[body.agent].states;
 const stateOk=states.includes(body.state)||(allowUnconfigured&&body.state===config[body.agent].probe);
 return stateOk&&Number.isSafeInteger(body.observedAt)&&Math.abs(now-body.observedAt)<=maxAge;
}
export class AgentHeartbeat {
 constructor(state){this.state=state;}
 async fetch(request){
  const path=new URL(request.url).pathname;
  if(path==='/snapshot'&&request.method==='GET'){
   const rows=await Promise.all(Object.keys(config).map(async id=>[id,await this.state.storage.get(id)||null]));
   return json(200,Object.fromEntries(rows));
  }
  if(path==='/targets'){
   if(request.method==='GET')return json(200,{targets:await this.state.storage.get('targets')||{}});
   if(request.method!=='PUT')return json(405,{error:'Method not allowed'});
   const raw=await request.text();
   if(raw.length>4096)return json(413,{error:'Payload too large'});
   let body;try{body=JSON.parse(raw);}catch{return json(400,{error:'Invalid JSON'});}
   const targets=body&&body.targets;
   if(!targets||typeof targets!=='object'||Array.isArray(targets))return json(400,{error:'Invalid targets'});
   await this.state.storage.put('targets',targets);
   return json(200,{targets});
  }
  if(path!=='/ingest'||request.method!=='POST')return json(404,{error:'Not found'});
  const row=await request.json();
  if(!validateHeartbeat(row,Date.now(),{allowUnconfigured:true}))return json(400,{error:'Invalid snapshot'});
  const accepted=await this.state.storage.transaction(async tx=>{
   const old=await tx.get(row.agent);
   if(old&&old.observedAt>=row.observedAt)return false;
   await tx.put(row.agent,row);return true;
  });
  return json(accepted?200:409,{accepted});
 }
}
export async function heartbeatRoute(request,env){
 if(new URL(request.url).pathname!==PATH)return null;
 if(request.method!=='POST')return json(405,{error:'Method not allowed'});
 if(env?.DEPLOYMENT_ENV!=='production'||!env.AGENT_HEARTBEAT)return json(503,{error:'Telemetry disabled'});
 const signature=request.headers.get('x-haress-signature')||'';
 if(!/^[a-f0-9]{64}$/.test(signature))return json(403,{error:'Forbidden'});
 const len=Number(request.headers.get('content-length'));
 if(len>1024)return json(413,{error:'Payload too large'});
 // Bound streamed bytes, including requests without Content-Length.
 const reader=request.body?.getReader();if(!reader)return json(400,{error:'Missing payload'});
 const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1024){await reader.cancel();return json(413,{error:'Payload too large'});}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 let body;try{body=JSON.parse(new TextDecoder().decode(bytes));}catch{return json(400,{error:'Invalid JSON'});}
 if(!validateHeartbeat(body,Date.now()))return json(400,{error:'Invalid snapshot'});
 const secret=env[config[body.agent].key];
 if(typeof secret!=='string'||secret.length<32)return json(503,{error:'Telemetry disabled'});
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const sig=Uint8Array.from(signature.match(/../g),x=>parseInt(x,16));
 if(!await crypto.subtle.verify('HMAC',key,sig,bytes))return json(403,{error:'Forbidden'});
 const stub=env.AGENT_HEARTBEAT.get(env.AGENT_HEARTBEAT.idFromName('hermes'));
 return stub.fetch('https://heartbeat/ingest',{method:'POST',body:JSON.stringify(body)});
}
export async function readHeartbeat(env,now=Date.now()){
 if(!env?.AGENT_HEARTBEAT)return {};
 try{
  const stub=env.AGENT_HEARTBEAT.get(env.AGENT_HEARTBEAT.idFromName('hermes'));
  const res=await stub.fetch('https://heartbeat/snapshot');
  if(!res.ok)return {};
  const rows=await res.json(), out={};
  for(const id of Object.keys(config)){
   const row=rows[id];
   if(!row||row.agent!==id||!Number.isSafeInteger(row.observedAt)||row.observedAt>now+MAX_AGE)continue;
   // "No monitoring address" is a configuration fact, not a liveness one, so it never ages into stale.
   const unconfigured=row.state==='not_configured';
   const shaped=validateHeartbeat(row,now,{allowUnconfigured:true,maxAge:Number.MAX_SAFE_INTEGER});
   const state=!shaped?'unknown':unconfigured?row.state:now-row.observedAt>MAX_AGE?'stale':row.state;
   out[id]={state,observedAt:new Date(row.observedAt).toISOString(),checkedAt:new Date(row.observedAt).toISOString()};
   if(id==='center'){
    out[id].counts=out[id].state==='queue_ready'?row.counts:null;
    out[id].workers=out[id].state==='queue_ready'?row.workers||null:null;
   }
  }
  return out;
 }catch{return {};}
}
