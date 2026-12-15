import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {AgentHeartbeat,heartbeatRoute,readHeartbeat} from './agent-heartbeat.js';
import {handleRequest} from './index.js';
const secret='test-only-not-a-real-credential-0123456789';
const base='https://test.example/api/agent-heartbeat';
function fixture(){
 const rows=new Map();
 const storage={get:async k=>rows.get(k),put:async(k,v)=>rows.set(k,v),transaction:async f=>f(storage)};
 const object=new AgentHeartbeat({storage});
 const env={DEPLOYMENT_ENV:'production',HERMES_HEARTBEAT_KEY:secret,AGENT_HEARTBEAT:{idFromName:n=>n,get:()=>({fetch:(url,init)=>object.fetch(new Request(url,init))})}};
 return {env,rows};
}
function req(data,key=secret){
 const body=JSON.stringify(data);
 return new Request(base,{method:'POST',body,headers:{'x-haress-signature':createHmac('sha256',key).update(body).digest('hex')}});
}
test('signed heartbeat accepts once and stale data is marked stale',async()=>{
 const {env}=fixture();const observedAt=Date.now(),row={agent:'hermes',observedAt,state:'gateway_running'};
 assert.equal((await heartbeatRoute(req(row),env)).status,200);
 assert.equal((await heartbeatRoute(req(row),env)).status,409);
 assert.equal((await readHeartbeat(env,observedAt)).hermes.state,'gateway_running');
 assert.equal((await readHeartbeat(env,observedAt+120001)).hermes.state,'stale');
});
test('rejects wrong signature, excessive age, foreign agent, extra fields, unsigned, and public reads',async()=>{
 const {env,rows}=fixture();const row={agent:'hermes',observedAt:Date.now(),state:'gateway_running'};
 assert.equal((await heartbeatRoute(req(row,'wrong'),env)).status,403);
 for(const v of [{...row,observedAt:Date.now()-180000},{...row,agent:'foreign'},{...row,command:'ls'},{...row,state:'online'}])assert.equal((await heartbeatRoute(req(v),env)).status,400);
 assert.equal((await heartbeatRoute(new Request(base,{method:'POST',body:'{}'}),env)).status,403);
 assert.equal((await heartbeatRoute(new Request(base),env)).status,405);
 assert.equal(rows.size,0);
});
test('fails closed without dedicated key, and rejects oversized body',async()=>{
 const {env}=fixture();const row={agent:'hermes',observedAt:Date.now(),state:'gateway_running'};
 assert.equal((await heartbeatRoute(req(row),{...env,HERMES_HEARTBEAT_KEY:''})).status,503);
 assert.equal((await heartbeatRoute(req({...row,pad:'x'.repeat(2000)}),env)).status,413);
});
test('worker integration: route reaches dedicated binding without exposing read',async()=>{
 const {env}=fixture();
 const row={agent:'hermes',observedAt:Date.now(),state:'gateway_running'};
 const result=await handleRequest(req(row),env,async()=>{throw Error('external fetch forbidden');});
 assert.equal(result.status,200);assert.equal((await result.json()).accepted,true);
 assert.equal((await handleRequest(new Request(base),env,async()=>{throw Error('external fetch forbidden');})).status,405);
});

test('per-agent signing keys isolate local runtimes and readiness is not execution',async()=>{
 const {env}=fixture();env.CREWAI_HEARTBEAT_KEY='separate-crewai-test-key-not-real-012345';
 env.OPENCODE_HEARTBEAT_KEY='separate-opencode-test-key-not-real-012345';
 const row={agent:'crewai',observedAt:Date.now(),state:'lab_ready'};
 assert.equal((await heartbeatRoute(req(row),env)).status,403);
 assert.equal((await heartbeatRoute(req(row,env.CREWAI_HEARTBEAT_KEY),env)).status,200);
 const other={agent:'opencode',observedAt:Date.now(),state:'installed'};
 assert.equal((await heartbeatRoute(req(other,env.CREWAI_HEARTBEAT_KEY),env)).status,403);
 assert.equal((await heartbeatRoute(req(other,env.OPENCODE_HEARTBEAT_KEY),env)).status,200);
 const state=await readHeartbeat(env);assert.equal(state.crewai.state,'lab_ready');assert.equal(state.opencode.state,'installed');assert.equal(state.hermes,undefined);
});

test('command-center counts are separately signed, strictly bounded and expire',async()=>{
 const {env}=fixture();env.CENTER_HEARTBEAT_KEY='center-test-only-separate-key-0123456789';
 const observedAt=Date.now(),row={agent:'center',observedAt,state:'queue_ready',counts:{done:5,failed:0,queued:0,running:0}};
 assert.equal((await heartbeatRoute(req(row),env)).status,403);
 for(const counts of [{...row.counts,done:-1},{...row.counts,done:1.5},{...row.counts,done:1000001},{...row.counts,extra:1},null]){
  assert.equal((await heartbeatRoute(req({...row,counts},env.CENTER_HEARTBEAT_KEY),env)).status,400);
 }
 assert.equal((await heartbeatRoute(req({...row,state:'unknown'},env.CENTER_HEARTBEAT_KEY),env)).status,400);
 assert.equal((await heartbeatRoute(req(row,env.CENTER_HEARTBEAT_KEY),env)).status,200);
 assert.deepEqual((await readHeartbeat(env,observedAt)).center.counts,row.counts);
 assert.equal((await heartbeatRoute(req(row,env.CENTER_HEARTBEAT_KEY),env)).status,409);
 const stale=(await readHeartbeat(env,observedAt+120001)).center;
 assert.equal(stale.state,'stale');assert.equal(stale.counts,null);
 assert.equal((await heartbeatRoute(req({...row,observedAt:observedAt+1,state:'queue_unavailable',counts:null},env.CENTER_HEARTBEAT_KEY),env)).status,200);
 assert.equal((await readHeartbeat(env)).center.counts,null);
});

test('worker breakdown is reconciled, bounded, backward compatible and never shown stale',async()=>{
 const {env}=fixture();env.CENTER_HEARTBEAT_KEY=secret;
 const observedAt=Date.now(),counts={done:9,failed:0,queued:0,running:0};
 const workers={omaar:{...counts,done:5},seragg:{...counts,done:4}};
 const row={agent:'center',observedAt,state:'queue_ready',counts,workers};
 for(const bad of [{...workers,unknown:counts},{...workers,seragg:{...counts,done:3}},{...workers,omaar:{...workers.omaar,running:-1}}]){
  assert.equal((await heartbeatRoute(req({...row,workers:bad}),env)).status,400);
 }
 assert.equal((await heartbeatRoute(req(row),env)).status,200);
 assert.deepEqual((await readHeartbeat(env,observedAt)).center.workers,workers);
 assert.equal((await readHeartbeat(env,observedAt+120001)).center.workers,null);
});
