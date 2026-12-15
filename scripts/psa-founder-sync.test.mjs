import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPair, SignJWT, createLocalJWKSet, exportJWK} from 'jose';
import {createHandler} from '../api/founder-orders.js';
import {run} from './psa-founder-sync.mjs';

const repo='Lutho8/peptide-south-africa-com';
const workflow_ref=repo+'/.github/workflows/founder-store-sync.yml@refs/heads/main';
const pair=await generateKeyPair('RS256');
const resolve=createLocalJWKSet({keys:[{...await exportJWK(pair.publicKey),kid:'fixture'}]});
const url='https://www.peptide-south-africa.com/api/founder-orders';
const runtime={VERCEL_ENV:'production',VERCEL_PROJECT_ID:'prj_5BvjL0zY2hVAdlhpJ9DXYedY9MsQ',
 SUPABASE_URL:'https://eutszmrsukoqqeilzrbv.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-store'};
const runner={ACTIONS_ID_TOKEN_REQUEST_URL:'https://fixture.actions.githubusercontent.com/token',
 ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture-request',FOUNDER_STORE_SYNC_KEY:'fixture-crm',FOUNDER_TRANSFER_APPROVED:'true'};
const now=Math.floor(Date.now()/1000);
const sign=(overrides={})=>new SignJWT({
 iss:'https://token.actions.githubusercontent.com',aud:'psa-founder-store',iat:now,nbf:now-1,exp:now+300,
 repository:repo,repository_id:'1248593271',repository_owner_id:'216901634',workflow_ref,
 environment:'founder-check',event_name:'workflow_dispatch',runner_environment:'github-hosted',
 ref:'refs/heads/main',...overrides
}).setProtectedHeader({alg:'RS256',kid:'fixture'}).sign(pair.privateKey);
const invoke=(handler,token,body)=>handler(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)}));
const noRead=()=>{throw Error('unexpected store request')};
const handler=createHandler(resolve,runtime,noRead);
for(const [name,claims] of Object.entries({expiry:{exp:now-60},audience:{aud:'other'},issuer:{iss:'other'},
  branch:{ref:'refs/heads/other'},workflow:{workflow_ref:'other'},repo:{repository_id:'0'},
  owner:{repository_owner_id:'0'},environment:{environment:'other'},event:{event_name:'push'},
  runner:{runner_environment:'self-hosted'}})){
 test('reject wrong '+name,async()=>{
  const res=await invoke(handler,await sign(claims),{mode:'check'});
  assert.ok([401,403].includes(res.status));
 });
}
test('reject forged token and prevent check token escalation',async()=>{
 assert.equal((await invoke(handler,'invalid',{mode:'check'})).status,401);
 assert.equal((await invoke(handler,await sign(),{mode:'page',after:null})).status,403);
});
test('reject preview, wrong store and missing secret',async()=>{
 for(const change of [{SUPABASE_URL:'https://other.invalid'},{VERCEL_ENV:'preview'},{SUPABASE_SERVICE_ROLE_KEY:''}]){
  const check=createHandler(resolve,{...runtime,...change},noRead);
  assert.equal((await invoke(check,await sign(),{mode:'check'})).status,503);
 }
});
test('manual transfer requires approval and dedicated key',async()=>{
 for(const change of [{FOUNDER_TRANSFER_APPROVED:''},{FOUNDER_STORE_SYNC_KEY:''}]){
  await assert.rejects(run('--transfer',{...runner,...change},noRead),/not authorized/);
 }
 await assert.rejects(run(undefined,runner,noRead),/Select/);
});
const orders=Array.from({length:201},(_,n)=>({id:'00000000-0000-4000-8000-'+String(n+1).padStart(12,'0'),user_id:null,
 customer_name:'Test',customer_email:'synthetic@example.invalid',order_items:[{sku:'fixture',qty:1}],
 status:['pending','paid','refunded','cancelled'][n%4],paid_at:n%4===1?'2026-01-01T00:00:00Z':null,total:123.45}));
function fixture(mode){
 const calls={read:0,write:0};
 const service=createHandler(resolve,runtime,async (u,o)=>{
  calls.read++;
  assert.equal(u.origin,runtime.SUPABASE_URL);
  assert.equal(o.headers.apikey,'fixture-store');
  assert.equal(o.redirect,'error');
  assert.equal(u.searchParams.get('currency'),'eq.ZAR');
  assert.equal(u.searchParams.get('order'),'id.asc');
  const after=u.searchParams.get('id')?.slice(3)||'';
  if(mode==='denied')return new Response(null,{status:401});
  if(mode==='empty')return Response.json([]);
  if(mode==='duplicate'&&after)return Response.json([orders[0]]);
  return Response.json(orders.filter(row=>row.id>after).slice(0,73).map(row=>({...row,private_note:'never-export'})));
 });
 const send=async (target,opts)=>{
  const u=new URL(target);
  assert.equal(opts.redirect,'error');
  if(u.hostname==='fixture.actions.githubusercontent.com'){
   assert.equal(u.searchParams.get('audience'),'psa-founder-store');
   return Response.json({value:await sign({environment:mode==='check'?'founder-check':'founder-protected'})});
  }
  if(u.href===url){
   const res=await service(new Request(u,opts));
   assert.match(res.headers.get('cache-control'),/no-store/);
   return res;
  }
  assert.equal(u.href,'https://svc-95ck05kq488grmrc.graphed.cloud/api/founder/store-sync');
  calls.write++;
  assert.equal(opts.headers.Authorization,'Bearer fixture-crm');
  const data=JSON.parse(opts.body);
  assert.deepEqual(data.orders,orders);
  assert.ok(!opts.body.includes('fixture-store'));
  if(mode==='crm401')return new Response(null,{status:401});
  return Response.json({orders:mode==='count'?0:orders.length,asOf:mode==='stale'?'old':data.asOf});
 };
 return {calls,send};
}
test('configuration check has zero order and CRM calls',async()=>{
 const {send,calls}=fixture('check');
 assert.deepEqual(await run('--check',{...runner,FOUNDER_STORE_SYNC_KEY:''},send),{configured:true});
 assert.deepEqual(calls,{read:0,write:0});
});
test('201 synthetic orders, short pages, exact payment fields and one acknowledgement',async()=>{
 const {send,calls}=fixture('transfer');
 assert.deepEqual(await run('--transfer',runner,send),{confirmed:201});
 assert.deepEqual(calls,{read:4,write:1});
});
for(const [mode,expected] of Object.entries({denied:/502/,duplicate:/Duplicate/,empty:/Empty/,crm401:/401/,count:/Unconfirmed/,stale:/Unconfirmed/})){
 test('stop safely on '+mode,async()=>{
  const {send,calls}=fixture(mode);
  await assert.rejects(run('--transfer',runner,send),expected);
  assert.equal(calls.write,['crm401','count','stale'].includes(mode)?1:0);
 });
}
