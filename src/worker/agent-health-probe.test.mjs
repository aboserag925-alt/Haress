import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AgentHeartbeat,readHeartbeat,heartbeatRoute} from './agent-heartbeat.js';
import {runHealthProbe,healthTargets,sanitizeTargets,effectiveTargets} from './agent-health-probe.js';
import {agentHealthTargetsRoute} from './agent-health-targets.js';
import {handleRequest} from './index.js';

function fixture(urls){
 const rows=new Map();
 const storage={get:async k=>rows.get(k),put:async(k,v)=>rows.set(k,v),transaction:async f=>f(storage)};
 const object=new AgentHeartbeat({storage});
 const env={DEPLOYMENT_ENV:'production',AGENT_HEARTBEAT:{idFromName:n=>n,get:()=>({fetch:(url,init)=>object.fetch(new Request(url,init))})}};
 if(urls!==undefined)env.AGENT_HEALTH_URLS=typeof urls==='string'?urls:JSON.stringify(urls);
 return {env,rows,object};
}
const admin={id:'00000000-0000-0000-0000-000000000001',email:'owner@example.test'};
const access={authenticateAdmin:async req=>(req.headers.get('authorization')==='Bearer admin'?admin:null)};
function putTargets(env,body,token='admin'){
 return agentHealthTargetsRoute(new Request('https://test.example/api/admin/agent-health-targets',{method:'PUT',body:JSON.stringify(body),headers:{authorization:'Bearer '+token}}),access,env);
}
function respond(body,{status=200}={}){
 return async()=>new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
}

test('with no address an agent is recorded as not configured, never as down',async()=>{
 const {env,rows}=fixture();
 let called=0;
 const out=await runHealthProbe(env,async()=>{called++;return new Response('{"ok":true}');});
 assert.equal(called,0);
 assert.deepEqual(out.probed,[]);
 assert.deepEqual(out.unconfigured.sort(),['center','crewai','hermes','opencode']);
 assert.deepEqual(out.watched,[]);
 for(const id of ['hermes','crewai','opencode','center'])assert.equal(rows.get(id).state,'not_configured');
 const snap=await readHeartbeat(env);
 assert.equal(snap.hermes.state,'not_configured');
 assert.match(snap.hermes.checkedAt,/^\d{4}-\d{2}-\d{2}T/);
 // A configuration fact does not age into stale, however long ago it was checked.
 assert.equal((await readHeartbeat(env,Date.now()+86400000)).hermes.state,'not_configured');
});

test('a healthy endpoint records the ready state it observed',async()=>{
 const {env,rows}=fixture({hermes:'https://agent.example/hermes/health'});
 const seen=[];
 const out=await runHealthProbe(env,async url=>{seen.push(url);return new Response('{"ok":true}',{status:200});});
 assert.deepEqual(seen,['https://agent.example/hermes/health']);
 assert.deepEqual(out.probed,[{agent:'hermes',state:'gateway_running'}]);
 assert.equal(rows.get('hermes').state,'gateway_running');
 assert.equal(rows.get('crewai').state,'not_configured');
 const snap=await readHeartbeat(env);
 assert.equal(snap.hermes.state,'gateway_running');
 assert.equal(snap.crewai.state,'not_configured');
});

test('an unreachable, failing or unconvincing endpoint records the down state',async()=>{
 const cases=[
  async()=>{throw new Error('connect ECONNREFUSED');},
  async()=>new Response('{"ok":true}',{status:500}),
  async()=>new Response('{"ok":false}',{status:200}),
  async()=>new Response('<html>login</html>',{status:200}),
  async()=>new Response('{"ok":true,"extra":"'.padEnd(5000,'x'),{status:200})
 ];
 for(const impl of cases){
  const {env,rows}=fixture({hermes:'https://agent.example/hermes/health'});
  const out=await runHealthProbe(env,impl);
  assert.deepEqual(out.probed,[{agent:'hermes',state:'gateway_stopped'}]);
  assert.equal(rows.get('hermes').state,'gateway_stopped');
 }
});

test('the center reports queue counts only when its endpoint supplies valid ones',async()=>{
 const good={ok:true,counts:{done:3,failed:0,queued:1,running:2},workers:{omaar:{done:2,failed:0,queued:1,running:1},seragg:{done:1,failed:0,queued:0,running:1}}};
 const {env,rows}=fixture({center:'https://agent.example/center/health'});
 await runHealthProbe(env,respond(good));
 assert.equal(rows.get('center').state,'queue_ready');
 assert.deepEqual(rows.get('center').counts,{done:3,failed:0,queued:1,running:2});
 assert.deepEqual((await readHeartbeat(env)).center.counts,{done:3,failed:0,queued:1,running:2});

 for(const body of [{ok:true},{ok:true,counts:{done:1}},{ok:true,counts:{done:1,failed:0,queued:0,running:'2'}},{ok:false,counts:good.counts}]){
  const f=fixture({center:'https://agent.example/center/health'});
  await runHealthProbe(f.env,respond(body));
  assert.equal(f.rows.get('center').state,'queue_unavailable');
 }
});

test('only known agents over https are accepted as targets',async()=>{
 assert.deepEqual(healthTargets({AGENT_HEALTH_URLS:'not json'}),{});
 assert.deepEqual(healthTargets({AGENT_HEALTH_URLS:'[]'}),{});
 assert.deepEqual(sanitizeTargets({hermes:'http://agent.example/hermes',crewai:'ftp://x/y',opencode:'nonsense',foreign:'https://agent.example/x'}),{});
 assert.deepEqual(Object.keys(healthTargets({AGENT_HEALTH_URLS:JSON.stringify({opencode:'https://agent.example/opencode'})})),['opencode']);
});

test('an address added at runtime is watched on the next tick, with no deploy',async()=>{
 const {env,rows}=fixture();
 let now=Date.now();
 await runHealthProbe(env,respond({ok:true}),now);
 assert.equal(rows.get('hermes').state,'not_configured');

 const saved=await putTargets(env,{targets:{hermes:'https://agent.example/hermes/health'}});
 assert.equal(saved.status,200);
 assert.deepEqual(await effectiveTargets(env),{hermes:'https://agent.example/hermes/health'});
 await runHealthProbe(env,respond({ok:true}),now+=1000);
 assert.equal(rows.get('hermes').state,'gateway_running');

 const cleared=await putTargets(env,{targets:{}});
 assert.equal(cleared.status,200);
 await runHealthProbe(env,respond({ok:true}),now+=1000);
 assert.equal(rows.get('hermes').state,'not_configured');
});

test('a snapshot the store refuses is counted, not reported as probed',async()=>{
 const {env,rows}=fixture({hermes:'https://agent.example/hermes/health'});
 const now=Date.now();
 await runHealthProbe(env,respond({ok:true}),now);
 // The same instant again: the store keeps the row it already has, so the probe must not claim it.
 const second=await runHealthProbe(env,respond({ok:false}),now);
 assert.deepEqual(second.probed,[]);
 // All four agents are probed at the same instant, so every row is refused by the same guard.
 assert.deepEqual(second.rejected.map(r=>r.reason),['stale_snapshot','stale_snapshot','stale_snapshot','stale_snapshot']);
 assert.deepEqual(second.rejected.map(r=>r.agent),['hermes','crewai','opencode','center']);
 assert.equal(rows.get('hermes').state,'gateway_running');

 // One second later the same answer is stored, which is what makes the clock the cause above.
 const third=await runHealthProbe(env,respond({ok:false}),now+1000);
 assert.deepEqual(third.probed,[{agent:'hermes',state:'gateway_stopped'}]);
 assert.deepEqual(third.rejected,[]);
 assert.equal(rows.get('hermes').state,'gateway_stopped');
});

test('an ingest that refuses the row is counted, not reported as probed',async()=>{
 const {env}=fixture({hermes:'https://agent.example/hermes/health'});
 const refusing={...env,AGENT_HEARTBEAT:{idFromName:n=>n,get:()=>({fetch:async()=>new Response('{"error":"nope"}',{status:500})})}};
 const out=await runHealthProbe(refusing,respond({ok:true}),Date.now());
 assert.deepEqual(out.probed,[]);
 assert.equal(out.rejected.length,4);
 assert.ok(out.rejected.every(r=>r.reason==='ingest_refused'));
});

test('an ingest that throws is counted, not reported as probed',async()=>{
 const {env}=fixture({hermes:'https://agent.example/hermes/health'});
 const broken={...env,AGENT_HEARTBEAT:{idFromName:n=>n,get:()=>({fetch:async()=>{throw new Error('binding unavailable');}})}};
 const out=await runHealthProbe(broken,respond({ok:true}),Date.now());
 assert.deepEqual(out.probed,[]);
 assert.equal(out.rejected.length,4);
 assert.ok(out.rejected.every(r=>r.reason==='ingest_failed'));
});

test('without the heartbeat binding the probe reports an empty result and never throws',async()=>{
 const out=await runHealthProbe({DEPLOYMENT_ENV:'production'},respond({ok:true}));
 assert.deepEqual(out,{probed:[],rejected:[],unconfigured:[],watched:[]});
});

test('the targets route refuses anonymous callers and invalid addresses',async()=>{
 const {env,rows}=fixture();
 assert.equal((await putTargets(env,{targets:{hermes:'https://a.example/h'}},'nope')).status,403);
 assert.equal((await putTargets(env,{targets:{hermes:'http://a.example/h'}})).status,400);
 assert.equal((await putTargets(env,{targets:{foreign:'https://a.example/h'}})).status,400);
 assert.equal((await putTargets(env,{targets:'x'})).status,400);
 assert.equal(rows.get('targets'),undefined);

 await runHealthProbe(env,respond({ok:true}));
 const get=await agentHealthTargetsRoute(new Request('https://test.example/api/admin/agent-health-targets',{headers:{authorization:'Bearer admin'}}),access,env);
 assert.equal(get.status,200);
 const body=await get.json();
 assert.deepEqual(body.unconfigured.sort(),['center','crewai','hermes','opencode']);
 assert.equal(body.runtime.hermes.state,'not_configured');
});

test('the public heartbeat route still refuses a probe-only state',async()=>{
 const {env}=fixture();
 const body=JSON.stringify({agent:'hermes',observedAt:Date.now(),state:'not_configured'});
 const res=await heartbeatRoute(new Request('https://test.example/api/agent-heartbeat',{method:'POST',body,headers:{'x-haress-signature':'a'.repeat(64)}}),env);
 assert.equal(res.status,400);
});

test('the scheduled handler probes, writes and says what it did',async()=>{
 const {env,rows}=fixture({crewai:'https://agent.example/crewai/health'});
 const original=globalThis.fetch;
 const logged=[];
 globalThis.fetch=respond({ok:true});
 const originalLog=console.log;
 console.log=(...args)=>logged.push(args.join(' '));
 try{
  const pending=[];
  const mod=await import('./index.js');
  await mod.default.scheduled({cron:'* * * * *'},env,{waitUntil:p=>pending.push(p)});
  await Promise.all(pending);
  assert.equal(rows.get('crewai').state,'lab_ready');
  assert.equal(rows.get('hermes').state,'not_configured');
  const summary=JSON.parse(logged.find(line=>line.includes('agent_health_probe')));
  assert.deepEqual(summary,{event:'agent_health_probe',cron:'* * * * *',probed:1,rejected:0,unconfigured:3,watched:1});
 }finally{globalThis.fetch=original;console.log=originalLog;}
});

test('the probe never widens the heartbeat surface',async()=>{
 const {env}=fixture({hermes:'https://agent.example/hermes/health'});
 await runHealthProbe(env,respond({ok:true}));
 const res=await handleRequest(new Request('https://test.example/api/agent-heartbeat',{method:'GET'}),env,async()=>new Response('{}'));
 assert.equal(res.status,405);
 const unsigned=await handleRequest(new Request('https://test.example/api/agent-heartbeat',{method:'POST',body:'{}'}),env,async()=>new Response('{}'));
 assert.equal(unsigned.status,403);
});
