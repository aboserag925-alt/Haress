import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AgentChat,agentChatRoute} from './agent-chat.js';
import {adminApiRoute,adminRoutesEnabled} from './admin-api.js';
const a='123e4567-e89b-42d3-a456-426614174000',b='123e4567-e89b-42d3-a456-426614174001',id='123e4567-e89b-42d3-a456-426614174002';
const url='https://test.example/api/admin/agent-chat?agent=hermes';
// Mirrors the storage API the inbox uses: get, put (single or multi-key), delete (one key or a
// list), and list({prefix}) in key order.
function storageFake(seed){
 const rows=new Map(seed||[]);
 const keysWithPrefix=prefix=>[...rows.keys()].filter(k=>typeof k==='string'&&k.startsWith(prefix)).sort();
 const storage={
  rows,
  get:async k=>rows.get(k),
  put:async(k,v)=>{
   if(k&&typeof k==='object'&&!Array.isArray(k)){for(const [key,value] of Object.entries(k))rows.set(key,value);return;}
   rows.set(k,v);
  },
  delete:async k=>{for(const key of Array.isArray(k)?k:[k])rows.delete(key);},
  list:async({prefix=''}={})=>{const out=new Map();for(const key of keysWithPrefix(prefix))out.set(key,rows.get(key));return out;},
  transaction:async f=>f(storage)
 };
 return storage;
}
function fixture(extra){
 const objects=new Map();
 const env=Object.assign({},extra||{},{AGENT_CHAT:{idFromName:n=>n,get:n=>{
  if(!objects.has(n))objects.set(n,new AgentChat({storage:storageFake()},env));
  return {fetch:(u,i)=>objects.get(n).fetch(new Request(u,i))};
 }}});
 return {env,objects};
}
const access=id=>({authenticateAdmin:async()=>id?{id}:null});
const post=(u=url,body={id,text:'private message'})=>new Request(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('authenticated account and selected agent isolate chat; retry is idempotent',async()=>{
 const {env}=fixture();
 const res=await agentChatRoute(post(),access(a),env);assert.equal(res.status,201);assert.equal((await res.json()).delivery,'not_connected');
 assert.equal((await agentChatRoute(post(),access(a),env)).status,200);
 assert.equal((await agentChatRoute(post(url,{id,text:'different'}),access(a),env)).status,409);
 for(const [user,u,count] of [[a,url,1],[b,url,0],[a,url.replace('hermes','crewai'),0]]){
  const r=await agentChatRoute(new Request(u),access(user),env);assert.equal((await r.json()).messages.length,count);
 }
});
test('anonymous, injected owner, forged reply and invalid agent are denied',async()=>{
 const {env,objects}=fixture();
 assert.equal((await agentChatRoute(post(),access(null),env)).status,403);
 assert.equal((await agentChatRoute(post(url+'&user='+b),access(a),env)).status,400);
 assert.equal((await agentChatRoute(post(url,{id,text:'fake',role:'agent'}),access(a),env)).status,400);
 assert.equal((await agentChatRoute(post(url.replace('hermes','unknown')),access(a),env)).status,400);
 assert.equal((await agentChatRoute(post(url,{id,text:'x'.repeat(2001)}),access(a),env)).status,400);
 assert.equal(objects.size,1);
});
test('worker admin route verifies identity before selecting storage',async()=>{
 const {env}=fixture();
 Object.assign(env,{DEPLOYMENT_ENV:'production',SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service'});
 const fake=async(u,i)=>{if(u.includes('/auth/v1/user'))return Response.json({id:a});if(u.includes('/admin_users?'))return Response.json([{user_id:a}]);throw Error('unexpected');};
 const denied=await adminApiRoute(new Request(url),env,fake);assert.equal(denied.status,403);
 const allowed=await adminApiRoute(new Request(url,{headers:{Authorization:'Bearer valid'}}),env,fake);assert.equal(allowed.status,200);assert.equal(allowed.headers.get('cache-control'),'no-store');
});

test('clearing one thread leaves other supervisors and agents untouched',async()=>{
 const {env}=fixture();
 await agentChatRoute(post(),access(a),env);
 await agentChatRoute(post(),access(b),env);
 await agentChatRoute(post(url.replace('hermes','crewai')),access(a),env);
 assert.equal((await agentChatRoute(new Request(url,{method:'DELETE'}),access(a),env)).status,200);
 for(const [user,u,count] of [[a,url,0],[b,url,1],[a,url.replace('hermes','crewai'),1]]){
  const r=await agentChatRoute(new Request(u),access(user),env);assert.equal((await r.json()).messages.length,count);
 }
});

test('a configured webhook receives the message and the thread records delivery',async()=>{
 const sent=[];
 const original=globalThis.fetch;
 globalThis.fetch=async(u,i)=>{sent.push({url:String(u),init:i});return new Response('ok',{status:200});};
 try{
  const {env}=fixture({AGENT_HERMES_CHAT_WEBHOOK:'https://agent.example/hook',AGENT_CHAT_DELIVERY_SECRET:'s'.repeat(32)});
  const res=await agentChatRoute(post(),access(a),env);assert.equal(res.status,201);
  const body=await res.json();assert.equal(body.delivery,'delivered');assert.equal(body.message.state,'delivered');
  assert.equal(sent.length,1);assert.equal(sent[0].url,'https://agent.example/hook');
  assert.match(sent[0].init.headers['x-haress-signature'],/^[a-f0-9]{64}$/);
  assert.equal(JSON.parse(sent[0].init.body).message.text,'private message');
  const thread=await agentChatRoute(new Request(url),access(a),env);
  const read=await thread.json();assert.equal(read.delivery,'connected');assert.equal(read.messages[0].state,'delivered');
 }finally{globalThis.fetch=original;}
});

test('a failed push stays visible and is retried with the same message id',async()=>{
 const original=globalThis.fetch;
 let mode='fail';
 globalThis.fetch=async()=>{if(mode==='fail')throw Error('network');return new Response('ok',{status:200});};
 try{
  const {env}=fixture({AGENT_HERMES_CHAT_WEBHOOK:'https://agent.example/hook'});
  const first=await agentChatRoute(post(),access(a),env);assert.equal(first.status,201);
  const failed=await first.json();assert.equal(failed.delivery,'delivery_failed');assert.equal(failed.message.state,'delivery_failed');
  mode='ok';
  const retry=await agentChatRoute(post(),access(a),env);assert.equal(retry.status,200);
  const delivered=await retry.json();assert.equal(delivered.delivery,'delivered');assert.equal(delivered.message.attempts,2);
  const again=await agentChatRoute(post(),access(a),env);assert.equal((await again.json()).message.attempts,2);
 }finally{globalThis.fetch=original;}
});

test('a non-https webhook is ignored instead of leaking the message over plain http',async()=>{
 const {env}=fixture({AGENT_HERMES_CHAT_WEBHOOK:'http://agent.example/hook'});
 const res=await agentChatRoute(post(),access(a),env);assert.equal(res.status,201);
 const body=await res.json();assert.equal(body.delivery,'not_connected');assert.equal(body.message.state,'saved_not_dispatched');
});

test('admin routes open on a preview worker only behind PREVIEW_ADMIN_ENABLED and only on the test project',()=>{
 const testProject='https://bevyztwoijjzfngutnys.supabase.co';
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'production'}),true);
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'preview'}),false);
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'preview',PREVIEW_ADMIN_ENABLED:'true'}),false);
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'preview',PREVIEW_ADMIN_ENABLED:'true',SUPABASE_URL:testProject}),true);
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'preview',PREVIEW_ADMIN_ENABLED:'1',SUPABASE_URL:testProject}),false);
 assert.equal(adminRoutesEnabled({PREVIEW_ADMIN_ENABLED:'true',SUPABASE_URL:testProject}),false);
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'preview',PREVIEW_ADMIN_ENABLED:'true',SUPABASE_URL:'https://uzepglfimareggswjzlf.supabase.co'}),false);
 assert.equal(adminRoutesEnabled({DEPLOYMENT_ENV:'preview',PREVIEW_ADMIN_ENABLED:'true',SUPABASE_URL:'not a url'}),false);
 assert.equal(adminRoutesEnabled(null),false);
});

test('a message already claimed as dispatching is not sent a second time',async()=>{
 let sent=0;
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{sent++;return new Response('ok',{status:200});};
 try{
  const now=new Date().toISOString();
  const key='chat:hermes:'+now+':'+id;
  const storage=storageFake([
   [key,{id,text:'private message',role:'supervisor',createdAt:now,updatedAt:now,attempts:1,state:'dispatching',delivery:'dispatching'}],
   ['chatid:hermes:'+id,key]
  ]);
  const chat=new AgentChat({storage},{AGENT_HERMES_CHAT_WEBHOOK:'https://agent.example/hook'});
  const res=await chat.fetch(new Request('https://agent-chat/thread?agent=hermes',{method:'POST',body:JSON.stringify({id,text:'private message'})}));
  assert.equal(res.status,200);
  const body=await res.json();assert.equal(body.delivery,'dispatching');assert.equal(sent,0);
 }finally{globalThis.fetch=original;}
});

// The webhook call is the only await between reading the thread and writing it back, and a Durable
// Object lets other requests in while it is in flight. These two tests hold a send open long enough
// for a second one to land, which is the case that used to drop a stored message.
const slow=ms=>new Promise(r=>setTimeout(r,ms));
test('two sends that overlap a webhook call are both kept',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{await slow(20);return new Response('ok',{status:200});};
 const other='123e4567-e89b-42d3-a456-426614174010';
 try{
  const {env}=fixture({AGENT_HERMES_CHAT_WEBHOOK:'https://agent.example/hook'});
  const [first,second]=await Promise.all([
   agentChatRoute(post(url,{id,text:'first'}),access(a),env),
   agentChatRoute(post(url,{id:other,text:'second'}),access(a),env)
  ]);
  assert.equal(first.status,201);assert.equal(second.status,201);
  assert.equal((await first.json()).delivery,'delivered');
  assert.equal((await second.json()).delivery,'delivered');
  const read=await (await agentChatRoute(new Request(url),access(a),env)).json();
  assert.deepEqual(read.messages.map(m=>m.id).sort(),[id,other].sort());
  assert.ok(read.messages.every(m=>m.state==='delivered'));
 }finally{globalThis.fetch=original;}
});
test('a retried delivery does not overwrite a message that arrived meanwhile',async()=>{
 const original=globalThis.fetch;
 let mode='fail';
 globalThis.fetch=async()=>{if(mode==='fail')throw Error('network');await slow(20);return new Response('ok',{status:200});};
 const other='123e4567-e89b-42d3-a456-426614174011';
 try{
  const {env}=fixture({AGENT_HERMES_CHAT_WEBHOOK:'https://agent.example/hook'});
  assert.equal((await (await agentChatRoute(post(url,{id,text:'first'}),access(a),env)).json()).delivery,'delivery_failed');
  mode='ok';
  const [retry,second]=await Promise.all([
   agentChatRoute(post(url,{id,text:'first'}),access(a),env),
   agentChatRoute(post(url,{id:other,text:'while retrying'}),access(a),env)
  ]);
  assert.equal((await retry.json()).delivery,'delivered');
  assert.equal((await second.json()).delivery,'delivered');
  const read=await (await agentChatRoute(new Request(url),access(a),env)).json();
  assert.deepEqual(read.messages.map(m=>m.id).sort(),[id,other].sort());
  const retried=read.messages.find(m=>m.id===id);
  assert.equal(retried.state,'delivered');assert.equal(retried.attempts,2);
 }finally{globalThis.fetch=original;}
});
