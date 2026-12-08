import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentAlerts} from './src/agent-alerts.mjs';
test('missing telemetry is unknown, not offline',()=>{
 const a=agentAlerts({runtime:{},tasks:[]});assert.equal(a.length,4);assert.ok(a.every(x=>x.kind==='unknown'));
 assert.equal(agentAlerts(null)[0].kind,'unknown');
});
test('stale and failed records trigger warning; review requires attention',()=>{
 const a=agentAlerts({runtime:{hermes:{state:'stale'},crewai:{state:'lab_ready'},opencode:{state:'installed'},center:{state:'queue_ready',counts:{failed:0}}},tasks:[{id:'1',status:'READY_FOR_REVIEW',title:'review'},{id:'2',status:'FAILED'},{id:'3',status:'MERGED'}]});
 assert.equal(a.length,3);assert.equal(a[0].kind,'warning');assert.equal(a[1].taskId,'1');assert.equal(a[2].kind,'warning');
});
test('ready records do not fabricate a warning or task',()=>{
 assert.deepEqual(agentAlerts({runtime:{hermes:{state:'gateway_running'},crewai:{state:'lab_ready'},opencode:{state:'installed'},center:{state:'queue_ready',counts:{failed:0}}},tasks:[]}),[]);
});
test('local queue reports stale or failed without confusing website tasks',()=>{
 const s={runtime:{hermes:{state:'gateway_running'},crewai:{state:'lab_ready'},opencode:{state:'installed'},center:{state:'stale'}},tasks:[]};
 assert.equal(agentAlerts(s).length,1);assert.match(agentAlerts(s)[0].detail,/انتهت/);
 s.runtime.center={state:'queue_ready',counts:{failed:2}};
 assert.match(agentAlerts(s)[0].detail,/2/);
 s.runtime.center={state:'queue_ready',counts:{failed:0}};
 assert.deepEqual(agentAlerts(s),[]);
});
