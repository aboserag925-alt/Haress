import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { accountDeletionRoute } from './account-deletion.js';
import { handleRequest } from './index.js';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const owner = '33333333-3333-4333-8333-333333333333';
const ref = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const env = { ACCOUNT_DELETION_ENABLED:'true', SUPABASE_URL:'https://isolated-test.supabase.co',
  SUPABASE_ANON_KEY:'anonymous-fixture', SUPABASE_SERVICE_ROLE_KEY:'privileged-fixture', OWNER_ADMIN_IDS: owner };
function fixture() {
  const requests=new Map(); const mutations=[]; let called=0;
  const upstream = async (href, init) => {
    called++;
    const url=new URL(href);
    const headers=new Headers(init.headers);
    assert.equal(url.origin,env.SUPABASE_URL);
    if(url.pathname==='/auth/v1/user') {
      const id=({first,second,owner})[headers.get('authorization')?.slice(7)];
      return Response.json(id?{id}:{},{status:id?200:401});
    }
    assert.equal(headers.get('authorization'),'Bearer privileged-fixture');
    if(url.pathname==='/rest/v1/admin_users') {
      const id=url.searchParams.get('user_id').slice(3);
      return Response.json(id===second || id===owner ? [{user_id:id}] : []);
    }
    assert.equal(url.pathname,'/rest/v1/account_deletion_requests');
    if(init.method==='POST') {
      const data=JSON.parse(init.body);
      assert.deepEqual(Object.keys(data),['user_id']);
      assert.ok(headers.get('prefer').includes('ignore-duplicates'));
      mutations.push(data);
      if(!requests.has(data.user_id)) requests.set(data.user_id,{
        id:ref,user_id:data.user_id,requested_at:'2026-12-07T19:00:00Z'
      });
      return new Response(null,{status:204});
    }
    assert.equal(init.method,undefined);
    const actor=url.searchParams.get('user_id')?.slice(3);
    return Response.json(actor ? (requests.has(actor) ? [requests.get(actor)] : []) : [...requests.values()]);
  };
  return { upstream,mutations,get calls(){return called;} };
}
const endpoint='/api/member/account-deletion';
const inbox='/api/admin/account-deletions';
function req(path, token, method='GET', body) {
  const headers={};
  if(token) headers.Authorization='Bearer '+token;
  if(body) headers['Content-Type']='application/json';
  return new Request('https://horrass96.com'+path,{method,headers,body:body&&JSON.stringify(body)});
}
test('account deletion is disabled by default and anonymous callers cannot create a request',async()=>{
  const f=fixture();
  const disabled=await accountDeletionRoute(req(endpoint,'first','POST',{confirmed:true}),{},f.upstream);
  assert.equal(disabled.status,503);
  const denied=await accountDeletionRoute(req(endpoint,null,'POST',{confirmed:true}),env,f.upstream);
  assert.equal(denied.status,401);
  assert.equal(f.calls,0);
});
test('confirmed request is scoped to session and repeated requests keep the same reference',async()=>{
  const f=fixture();
  const denied=await accountDeletionRoute(req(endpoint,'first','POST',{confirmed:false}),env,f.upstream);
  assert.equal(denied.status,400);
  const otherId=await accountDeletionRoute(req(endpoint,'first','POST',{confirmed:true,user_id:second}),env,f.upstream);
  assert.equal(otherId.status,400);
  for(let i=0;i<2;i++){
    const saved=await accountDeletionRoute(req(endpoint,'first','POST',{confirmed:true}),env,f.upstream);
    assert.equal(saved.status,200);
    assert.match(saved.headers.get('Cache-Control'),/no-store/);
    assert.deepEqual(await saved.json(),{status:'pending',reference:ref,requestedAt:'2026-12-07T19:00:00Z'});
  }
  assert.deepEqual(f.mutations,[{user_id:first},{user_id:first}]);
  assert.deepEqual(await (await accountDeletionRoute(req(endpoint,'second'),env,f.upstream)).json(),{status:'none'});
});
test('owner can list requests but supervisors cannot, and no route deletes accounts',async()=>{
  const f=fixture();
  await accountDeletionRoute(req(endpoint,'first','POST',{confirmed:true}),env,f.upstream);
  assert.equal((await accountDeletionRoute(req(inbox,'second'),env,f.upstream)).status,403);
  const listed=await accountDeletionRoute(req(inbox,'owner'),env,f.upstream);
  assert.equal(listed.status,200);
  assert.equal((await listed.json()).items[0].userId,first);
  assert.equal((await accountDeletionRoute(req(endpoint,'first','DELETE'),env,f.upstream)).status,405);
  const blocked=await handleRequest(new Request('https://play.horrass96.com'+inbox),
    {...env,PLAY_READER_HOST:'play.horrass96.com'},f.upstream);
  assert.equal(blocked.status,404);
});
test('web and in-app paths reference public deletion page, and reader strips transfer prompt',()=>{
  const html=readFileSync('app/v3/index.html','utf8');
  const privacy=readFileSync('app/v3/privacy.html','utf8');
  const deletion=readFileSync('app/v3/delete-account.html','utf8');
  assert.match(html,/id="accountDeletionLink" href="\/v3\/delete-account\.html"/);
  assert.match(privacy,/href="(?:https:\/\/play\.horrass96\.com)?\/v3\/delete-account(?:\.html)?"/);
  assert.match(deletion,/id="deletionConfirmed" required/);
  assert.match(deletion,/mailto:[^"]+/);
  assert.match(html,/<dialog data-haress-web-only[^>]+id="supportDialog"/);
  assert.doesNotMatch(html,/<button(?![^>]*data-haress-web-only)[^>]*onclick="document\.getElementById\('supportDialog'\)\.showModal/);
});

test('the public deletion page starts verified email flow without a new account',()=>{
  const page=readFileSync('app/v3/delete-account.html','utf8');
  const ui=readFileSync('app/v3/account-deletion.js','utf8');
  const auth=readFileSync('src/auth-client.js','utf8');
  const home=readFileSync('app/v3/index.html','utf8');
  assert.equal([...home.matchAll(/id="accountDeletionLink"/g)].length,1);
  assert.match(page,/id="deletionVerifyForm"/);
  assert.match(page,/id="deletionVerify"[^>]+disabled/);
  assert.match(page,/id="deletionCodeForm" hidden/);
  assert.match(ui,/if \(!captchaToken \|\| verify.disabled\) return/);
  assert.match(auth,/new URL\('\/v3\/delete-account', window.location.origin\)/);
  assert.match(auth,/shouldCreateUser: false, emailRedirectTo, captchaToken/);
  assert.match(ui,/verificationEmail,code/);
  assert.doesNotMatch(ui,/await api\('POST'\)[\s\S]*window\.ahlAuth\.requestDeletionVerification/);
});
