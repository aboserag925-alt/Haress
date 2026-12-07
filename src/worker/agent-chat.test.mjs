import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AgentChat,agentChatRoute} from './agent-chat.js';
import {adminApiRoute} from './admin-api.js';
const a='123e4567-e89b-42d3-a456-426614174000',b='123e4567-e89b-42d3-a456-426614174001',id='123e4567-e89b-42d3-a456-426614174002';
const url='https://test.example/api/admin/agent-chat?agent=hermes';
function fixture(){
 const objects=new Map();
 const env={AGENT_CHAT:{idFromName:n=>n,get:n=>{
  if(!objects.has(n)){const rows=new Map();const storage={get:async k=>rows.get(k),put:async(k,v)=>rows.set(k,v),delete:async k=>rows.delete(k),transaction:async f=>f(storage)};objects.set(n,new AgentChat({storage}));}
  return {fetch:(u,i)=>objects.get(n).fetch(new Request(u,i))};
 }}};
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
