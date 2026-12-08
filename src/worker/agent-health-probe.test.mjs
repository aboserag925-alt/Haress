import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AgentHeartbeat,readHeartbeat} from './agent-heartbeat.js';
import {runHealthProbe,healthTargets} from './agent-health-probe.js';
import {handleRequest} from './index.js';

function fixture(urls){
 const rows=new Map();
 const storage={get:async k=>rows.get(k),put:async(k,v)=>rows.set(k,v),transaction:async f=>f(storage)};
 const object=new AgentHeartbeat({storage});
 const env={DEPLOYMENT_ENV:'production',AGENT_HEARTBEAT:{idFromName:n=>n,get:()=>({fetch:(url,init)=>object.fetch(new Request(url,init))})}};
 if(urls!==undefined)env.AGENT_HEALTH_URLS=typeof urls==='string'?urls:JSON.stringify(urls);
 return {env,rows};
}
function respond(body,{status=200}={}){
 return async()=>new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
}

test('no configured URL means no probe and no heartbeat',async()=>{
 const {env,rows}=fixture();
 let called=0;
 const out=await runHealthProbe(env,async()=>{called++;return new Response('{"ok":true}');});
 assert.deepEqual(out.probed,[]);
 assert.equal(called,0);
 assert.equal(rows.size,0);
 assert.deepEqual(out.skipped.sort(),['center','crewai','hermes','opencode']);
});

test('a healthy endpoint records the ready state it observed',async()=>{
 const {env,rows}=fixture({hermes:'https://agent.example/hermes/health'});
 const seen=[];
 const out=await runHealthProbe(env,async url=>{seen.push(url);return new Response('{"ok":true}',{status:200});});
 assert.deepEqual(seen,['https://agent.example/hermes/health']);
 assert.deepEqual(out.probed,[{agent:'hermes',state:'gateway_running'}]);
 assert.equal(rows.get('hermes').state,'gateway_running');
 assert.equal((await readHeartbeat(env)).hermes.state,'gateway_running');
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
 const snap=await readHeartbeat(env);
 assert.deepEqual(snap.center.counts,{done:3,failed:0,queued:1,running:2});

 for(const body of [{ok:true},{ok:true,counts:{done:1}},{ok:true,counts:{done:1,failed:0,queued:0,running:'2'}},{ok:false,counts:good.counts}]){
  const f=fixture({center:'https://agent.example/center/health'});
  await runHealthProbe(f.env,respond(body));
  assert.equal(f.rows.get('center').state,'queue_unavailable');
 }
});

test('only known agents over https are probed',async()=>{
 assert.deepEqual(healthTargets({AGENT_HEALTH_URLS:'not json'}),{});
 assert.deepEqual(healthTargets({AGENT_HEALTH_URLS:'[]'}),{});
 assert.deepEqual(healthTargets({AGENT_HEALTH_URLS:JSON.stringify({
  hermes:'http://agent.example/hermes',crewai:'ftp://x/y',opencode:'nonsense',foreign:'https://agent.example/x'
 })}),{});
 const ok=healthTargets({AGENT_HEALTH_URLS:JSON.stringify({opencode:'https://agent.example/opencode'})});
 assert.deepEqual(Object.keys(ok),['opencode']);
});

test('the scheduled handler probes and writes without any request',async()=>{
 const {env,rows}=fixture({crewai:'https://agent.example/crewai/health'});
 const original=globalThis.fetch;
 globalThis.fetch=respond({ok:true});
 try{
  const pending=[];
  const mod=await import('./index.js');
  await mod.default.scheduled({cron:'*/5 * * * *'},env,{waitUntil:p=>pending.push(p)});
  await Promise.all(pending);
  assert.equal(rows.get('crewai').state,'lab_ready');
 }finally{globalThis.fetch=original;}
});

test('the probe never widens the heartbeat surface',async()=>{
 const {env}=fixture({hermes:'https://agent.example/hermes/health'});
 await runHealthProbe(env,respond({ok:true}));
 const res=await handleRequest(new Request('https://test.example/api/agent-heartbeat',{method:'GET'}),env,async()=>new Response('{}'));
 assert.equal(res.status,405);
 const unsigned=await handleRequest(new Request('https://test.example/api/agent-heartbeat',{method:'POST',body:'{}'}),env,async()=>new Response('{}'));
 assert.equal(unsigned.status,403);
});
