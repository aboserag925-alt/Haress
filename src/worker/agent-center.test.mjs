import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adminApiRoute} from './admin-api.js';
const env={DEPLOYMENT_ENV:'production',SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'secret'};
const url='https://test.example/api/admin/agent-center';
const id='123e4567-e89b-42d3-a456-426614174000';
const date='2026-12-06T00:00:00Z';
function mock(admin=true){
 let calls=[];
 const fetch=async (url,init)=>{calls.push(url);assert.ok(!init.method||init.method==='GET');
 if(url.includes('/auth/v1/user'))return Response.json({id});
 if(url.includes('/admin_users?'))return Response.json(admin?[{user_id:id}]:[]);
 if(url.includes('/ai_reviews?'))return Response.json([{agent:'security',result:'PASS',created_at:date,report:'PRIVATE'},{agent:'security',result:'FAIL',created_at:date},{agent:'__proto__',result:'PASS',created_at:date}]);
 if(url.includes('/ai_tasks?'))return Response.json([{id,status:'WAITING_APPROVAL',risk:'high',updated_at:date,source:'PRIVATE'}]);
 throw Error('unexpected');
 };
 return {fetch,calls};
}
test('anonymous and ordinary user cannot read agent records',async()=>{
 for(const auth of [false,true]){const m=mock(false);const res=await adminApiRoute(new Request(url,{headers:auth?{Authorization:'Bearer test'}:{}}),env,m.fetch);assert.equal(res.status,403);assert.equal(m.calls.some(x=>x.includes('/ai_reviews?')||x.includes('/ai_tasks?')),false);}
});
test('admin gets bounded allowlisted task and review data, not report payloads or online status',async()=>{
 const m=mock();const res=await adminApiRoute(new Request(url,{headers:{Authorization:'Bearer test'}}),env,m.fetch);assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 const body=await res.json();assert.equal(body.reviews.security.result,'PASS');assert.equal(body.tasks[0].status,'WAITING_APPROVAL');assert.equal(Object.keys(body.reviews).length,1);assert.equal(JSON.stringify(body).includes('PRIVATE'),false);assert.equal(body.scope,'latest_records_only_not_live_connection');
});
test('DELETE denied with no database access',async()=>{const m=mock();const res=await adminApiRoute(new Request(url,{method:'DELETE'}),env,m.fetch);assert.equal(res.status,405);assert.equal(m.calls.length,0);});
test('proposed task requires admin and creates only tainted request with server-set approval flags',async()=>{
 const input={agent:'security',title:'Review',description:'Check access controls'};
 const req=()=>new Request(url,{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify(input)});
 const denied=mock(false);
 assert.equal((await adminApiRoute(req(),env,denied.fetch)).status,403);
 const m=mock();let writes=0;
 const fetch=async (url,init)=>{
  if(url.endsWith('/rpc/create_ai_task_with_audit')){
   writes++;const p=JSON.parse(init.body);
   assert.equal(p.p_actor_user_id,id);assert.equal(p.p_requires_approval,true);assert.equal(p.p_risk,'high');assert.equal(p.p_task_type,'security');
   return Response.json([{id,status:'PROPOSED',tainted:true,approved:false}]);
  }
  return m.fetch(url,init);
 };
 const res=await adminApiRoute(req(),env,fetch);assert.equal(res.status,201);assert.equal(writes,1);assert.equal((await res.json()).tainted,true);
});
test('rejects runtime dispatch, injected flags and unknown agent without writing',async()=>{
 for(const input of [{agent:'hermes',title:'x',description:'x'},{agent:'security',title:'x',description:'x',approved:true},{agent:'__proto__',title:'x',description:'x'}]){
  const m=mock();const res=await adminApiRoute(new Request(url,{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify(input)}),env,m.fetch);
  assert.equal(res.status,400);assert.equal(m.calls.some(x=>x.includes('/rpc/')),false);
 }
});
test('detail restricted to admin, valid UUID, bounded review and approval history',async()=>{
 const path=url+'?task='+id;
 const denied=mock(false);
 assert.equal((await adminApiRoute(new Request(path,{headers:{Authorization:'Bearer test'}}),env,denied.fetch)).status,403);
 const m=mock();let reads=0;
 const fetch=async (u,init)=>{
  if(u.includes('/ai_tasks?')||u.includes('/ai_reviews?')||u.includes('/ai_approvals?')){
   reads++;assert.ok(u.includes('eq.'+id));
   if(u.includes('/ai_tasks?'))return Response.json([{id,title:'Review',description:'test',status:'PROPOSED',risk:'high',tainted:true,updated_at:date}]);
   if(u.includes('/ai_reviews?'))return Response.json([{agent:'security',result:'PASS',report:{warnings:['warning'],data:{secret:'PRIVATE'}},created_at:date}]);
   return Response.json([{action:'IMPLEMENT',decision:'REJECTED',reason:'Review required',created_at:date}]);
  }
  return m.fetch(u,init);
 };
 const response=await adminApiRoute(new Request(path,{headers:{Authorization:'Bearer test'}}),env,fetch);
 assert.equal(response.status,200);const body=await response.json();assert.equal(reads,3);assert.equal(body.task.tainted,true);assert.equal(body.reviews[0].warnings[0],'warning');assert.equal(body.decisions[0].decision,'REJECTED');assert.equal(JSON.stringify(body).includes('PRIVATE'),false);
 assert.equal((await adminApiRoute(new Request(url+'?task=bad',{headers:{Authorization:'Bearer test'}}),env,m.fetch)).status,400);
});

test('agent endpoints do not fall through to backend when auth config is absent',async()=>{
 const incomplete={DEPLOYMENT_ENV:'production'};
 for(const path of ['/api/admin/agent-center','/api/admin/agent-chat']){
  const result=await adminApiRoute(new Request('https://test.example'+path),incomplete,async()=>{throw Error('unexpected network')});
  assert.equal(result.status,503);
  assert.equal(result.headers.get('cache-control'),'no-store');
 }
});
