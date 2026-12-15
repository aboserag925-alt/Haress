import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {agentCenterRoute} from './agent-center.js';
const owner={id:'123e4567-e89b-42d3-a456-426614174000'};
const key='test-only-diagnostic-secret-01234567890123456789';
const env={OWNER_ADMIN_IDS:owner.id,CENTER_DIAGNOSTICS_ENABLED:'true',CENTER_DIAGNOSTIC_KEY:key};
const access=user=>({authenticateAdmin:async()=>user,service:async()=>{throw Error('unexpected database write')}});
const req=(data,method='POST')=>new Request('https://local.test/api/admin/agent-center?diagnostic=1',{method,headers:{'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(data)}:{})});
test('diagnostic ticket requires owner, enabled feature and explicit consent',async()=>{
 const data={kind:'research-check',confirm:true};
 assert.equal((await agentCenterRoute(req(data),access(null),env)).status,403);
 assert.equal((await agentCenterRoute(req(data),access({id:'other'}),env)).status,403);
 assert.equal((await agentCenterRoute(req(data),access(owner),{})).status,403);
 assert.equal((await agentCenterRoute(req(data),access(owner),{...env,CENTER_DIAGNOSTICS_ENABLED:'false'})).status,503);
 assert.equal((await agentCenterRoute(req(data,'GET'),access(owner),env)).status,405);
 for(const body of [{kind:'research-check',confirm:false},{kind:'shell',confirm:true},{...data,command:'ls'},null])assert.equal((await agentCenterRoute(req(body),access(owner),env)).status,400);
});
test('issued ticket crosses real Python verifier and isolated SQLite queue once',async()=>{
 const res=await agentCenterRoute(req({kind:'research-check',confirm:true}),access(owner),env);
 assert.equal(res.status,201);assert.equal(res.headers.get('cache-control'),'no-store');
 const {ticket,delivery}=await res.json();assert.equal(delivery,'manual_import_required');
 assert.equal(ticket.signature,createHmac('sha256',key).update(ticket.payload).digest('hex'));
 const script=`import sys,json,sqlite3,tempfile,pathlib,runpy
m=runpy.run_path('scripts/data/import-local-diagnostic.py')
d=json.load(sys.stdin)
raw=json.dumps(d['ticket']).encode()
with tempfile.TemporaryDirectory() as folder:
 p=pathlib.Path(folder)/'queue.sqlite3'
 with sqlite3.connect(p) as c: c.execute("CREATE TABLE jobs(id TEXT PRIMARY KEY,kind TEXT,worker TEXT,state TEXT)")
 accept=m['import_ticket']
 assert accept(raw,d['key'],p)['status']=='queued'
 assert accept(raw,d['key'],p)['status']=='already_present'
 for r,k,n in [(raw,'wrong-key'*5,None),(raw,d['key'],json.loads(d['ticket']['payload'])['expiresAt'])]:
  try: accept(r,k,p,n)
  except ValueError: pass
  else: raise AssertionError('invalid accepted')
 with sqlite3.connect(p) as c: assert c.execute('SELECT kind,worker,state FROM jobs').fetchall()==[('research-check','seragg','queued')]
 print('PYTHON_SQLITE_PASS')`;
 const p=spawnSync('python3',['-c',script],{input:JSON.stringify({ticket,key}),encoding:'utf8',timeout:10000});
 assert.equal(p.status,0,p.stderr);assert.match(p.stdout,/PYTHON_SQLITE_PASS/);
});
// The switch only works if it is actually deployed with the Worker. It was missing from both
// configs, so the key was set and the path stayed unreachable.
test('the diagnostic switch is configured on the Worker that serves it',async()=>{
 const {readFile}=await import('node:fs/promises');
 const read=async name=>JSON.parse(await readFile(new URL('../../'+name,import.meta.url),'utf8'));
 const production=await read('wrangler.jsonc');
 const preview=await read('wrangler.preview.jsonc');
 assert.equal(production.vars.CENTER_DIAGNOSTICS_ENABLED,'true');
 assert.equal(preview.vars.CENTER_DIAGNOSTICS_ENABLED,'false');
});
