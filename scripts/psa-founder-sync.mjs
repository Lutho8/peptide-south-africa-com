import {existsSync} from "node:fs";
const envFile=process.argv[2];
if(envFile&&existsSync(envFile))process.loadEnvFile(envFile);
const storeUrl=process.env.SUPABASE_URL;
const storeKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
const syncKey=process.env.FOUNDER_STORE_SYNC_KEY;
if(!storeUrl||!storeKey||!syncKey)throw new Error("Store sync configuration is incomplete");
const orders=[];
for(let offset=0;;offset+=500){
 const url=new URL("/rest/v1/orders",storeUrl);
 url.searchParams.set("select","id,user_id,customer_name,customer_email,status,paid_at,total,order_items");
 url.searchParams.set("currency","eq.ZAR");
 url.searchParams.set("order","id.asc");
 url.searchParams.set("offset",String(offset));
 url.searchParams.set("limit","500");
 const response=await fetch(url,{headers:{apikey:storeKey,Authorization:"Bearer "+storeKey},signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw new Error("Store order read failed ("+response.status+")");
 const rows=await response.json();
 if(!Array.isArray(rows))throw new Error("Invalid store response");
 orders.push(...rows);
 if(rows.length<500)break;
}
const response=await fetch("https://svc-95ck05kq488grmrc.graphed.cloud/api/founder/store-sync",{
 method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+syncKey},
 body:JSON.stringify({orders,asOf:new Date().toISOString()}),signal:AbortSignal.timeout(120000),
});
if(!response.ok)throw new Error("CRM order sync failed ("+response.status+")");
const result=await response.json();
console.log("Synced "+result.orders+" store orders at "+result.asOf);
