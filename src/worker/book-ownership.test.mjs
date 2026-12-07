import assert from 'node:assert/strict';
import test from 'node:test';
import { bookOwnershipRoute } from './book-ownership.js';
import { handleRequest } from './index.js';

const owner = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const admin = '33333333-3333-4333-8333-333333333333';
const book = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const object = book + '.pdf';
const env = { PAID_BOOKS_ENABLED:'true', SUPABASE_URL:'https://test-project.supabase.co',
  SUPABASE_ANON_KEY:'test-anon-key', SUPABASE_SERVICE_ROLE_KEY:'test-service-key' };
const users = { 'account-owner':owner, 'active-subscriber':member, 'staff-account':admin };

function upstream({ unavailable = false, repeat = false, redirect = false, wrongOwner = false }={}) {
  const calls = [];
  const mocked = async (href, init) => {
    const url = new URL(href);
    const authorization = new Headers(init.headers).get('authorization');
    calls.push({ url, init, authorization });
    assert.equal(url.origin,env.SUPABASE_URL);
    if (url.pathname === '/auth/v1/user') {
      const id = users[authorization?.slice(7)];
      return Response.json(id?{id}:{error:'login required'},{status:id?200:401});
    }
    assert.equal(authorization,'Bearer test-service-key');
    if (url.pathname === '/rest/v1/admin_users')
      return Response.json(url.searchParams.get('user_id') === 'eq.'+admin ? [{user_id:admin}] : []);
    if (url.pathname === '/rest/v1/paid_books') return Response.json(unavailable ? [] : [{id:book,title:'كتاب تجريبي'}]);
    if (url.pathname === '/rest/v1/book_ownership') {
      if (init.method === 'POST') {
        assert.deepEqual(JSON.parse(init.body),{user_id:owner,book_id:book,granted_by:admin});
        assert.match(new Headers(init.headers).get('prefer'),/ignore-duplicates/);
        return Response.json(repeat?[]:[{book_id:book,granted_at:'2026-12-07T12:00:00Z'}]);
      }
      assert.equal(url.searchParams.get('paid_books.available'),'eq.true');
      return Response.json((wrongOwner || url.searchParams.get('user_id')==='eq.'+owner) ? [
        {user_id:owner,book_id:book,paid_books:{id:book,title:'كتاب تجريبي',object_path:object,available:!unavailable}}
      ] : []);
    }
    if (url.pathname === '/storage/v1/object/authenticated/haress-paid-books/'+object) {
      assert.equal(init.redirect,'manual');
      if (redirect) return new Response(null,{status:302,headers:{location:'https://elsewhere.example/file.pdf'}});
      return new Response('%PDF-fixture',{headers:{'Content-Type':'application/pdf','Content-Length':'12'}});
    }
    throw Error('Unexpected path '+url.pathname);
  };
  return {calls,mocked};
}
const req = (path, token, options={}) => new Request('https://play.horrass96.com'+path,{
  ...options, headers: token ? {Authorization:'Bearer '+token,'Content-Type':'application/json'} : {}
});

test('reader reports only its account books without exposing storage paths',async()=>{
  const u=upstream();
  const res=await bookOwnershipRoute(req('/api/member/books','account-owner'),env,u.mocked);
  assert.deepEqual(await res.json(),{items:[{id:book,title:'كتاب تجريبي'}]});
  assert.match(res.headers.get('Cache-Control'),/no-store/);
  assert.ok(u.calls.some(call=>call.url.searchParams.get('user_id')==='eq.'+owner));
  assert.ok(u.calls.every(call=>!call.url.pathname.includes('member_subscriptions')));
});

test('the worker checks book ownership on every PDF request, separately from subscription',async()=>{
  const u=upstream({wrongOwner:true});
  const url='/api/member/books/'+book+'/content';
  const anon=await bookOwnershipRoute(req(url),env,u.mocked);
  const subscriber=await bookOwnershipRoute(req(url,'active-subscriber'),env,u.mocked);
  assert.equal(anon.status,401);
  assert.equal(subscriber.status,404);
  assert.ok(u.calls.every(call=>!call.url.pathname.startsWith('/storage/')));
  const authorized=await bookOwnershipRoute(req(url,'account-owner'),env,u.mocked);
  assert.equal(authorized.status,200);
  assert.equal(authorized.headers.get('Content-Type'),'application/pdf');
  assert.equal(await authorized.text(),'%PDF-fixture');
});

test('private PDF never redirects the client or follows an upstream redirect',async()=>{
 const u=upstream({redirect:true});
 const res=await bookOwnershipRoute(req('/api/member/books/'+book+'/content','account-owner'),env,u.mocked);
 assert.equal(res.status,404);
 assert.equal(res.headers.get('location'),null);
});

test('grant requires authorized admin and explicit confirmation, and retries preserve the original grant',async()=>{
 const path='/api/admin/books/grant';
 const args={method:'POST',body:JSON.stringify({userId:owner,bookId:book,confirmed:true})};
 const u=upstream({repeat:true});
 assert.equal((await bookOwnershipRoute(req(path,'account-owner',args),env,u.mocked)).status,403);
 const unconfirmed={method:'POST',body:JSON.stringify({userId:owner,bookId:book,confirmed:false})};
 assert.equal((await bookOwnershipRoute(req(path,'staff-account',unconfirmed),env,u.mocked)).status,400);
 assert.equal(u.calls.filter(call=>call.init.method==='POST').length,0);
 const approved=await bookOwnershipRoute(req(path,'staff-account',args),env,u.mocked);
 assert.deepEqual(await approved.json(),{ok:true,alreadyGranted:true});
 assert.equal(u.calls.filter(call=>call.init.method==='POST').length,1);
});

test('the feature is off by default and reader host cannot reach grant endpoints',async()=>{
 const u=upstream();
 const off=await bookOwnershipRoute(req('/api/member/books','account-owner'),{},u.mocked);
 assert.equal(off.status,503);
 const res=await handleRequest(req('/api/admin/books/grant','staff-account',{method:'POST'}),
   {...env,PLAY_READER_HOST:'play.horrass96.com'},u.mocked);
 assert.equal(res.status,404);
 assert.equal(u.calls.length,0);
});
