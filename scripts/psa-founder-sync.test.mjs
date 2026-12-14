import assert from "node:assert/strict";
import test from "node:test";
test("scheduled sync sends orders to the private receiver without forwarding store credentials",async()=>{
 process.env.SUPABASE_URL="https://store.invalid";
 process.env.SUPABASE_SERVICE_ROLE_KEY="store-test-secret";
 process.env.FOUNDER_STORE_SYNC_KEY="receiver-test-secret";
 const originalFetch=globalThis.fetch;
 let reads=0,writes=0;
 globalThis.fetch=async(url,options)=>{
  if(new URL(url).origin==="https://store.invalid"){
   reads++;
   assert.equal(options.headers.Authorization,"Bearer store-test-secret");
   return Response.json([{id:"test-order",total:150}]);
  }
  writes++;
  assert.equal(String(url),"https://svc-95ck05kq488grmrc.graphed.cloud/api/founder/store-sync");
  assert.equal(options.headers.Authorization,"Bearer receiver-test-secret");
  assert.equal(options.body.includes("store-test-secret"),false);
  const report=JSON.parse(options.body);
  assert.equal(report.orders.length,1);
  return Response.json({orders:1,asOf:report.asOf});
 };
 try{await import("./psa-founder-sync.mjs");}
 finally{globalThis.fetch=originalFetch;}
 assert.equal(reads,1);assert.equal(writes,1);
});
