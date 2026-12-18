import { pathToFileURL } from 'node:url';

const store = 'https://www.peptide-south-africa.com/api/founder-orders';
const receiver = 'https://svc-95ck05kq488grmrc.graphed.cloud/api/founder/store-sync';
async function identity(env, send) {
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.actions.githubusercontent.com') ||
      !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw Error('Missing GitHub identity');
  url.searchParams.set('audience','psa-founder-store');
  const res = await send(url,{redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
  if (!res.ok) throw Error('GitHub identity unavailable');
  const {value}=await res.json();
  if (!value) throw Error('Empty GitHub identity');
  return value;
}

export async function run(mode,env=process.env,send=fetch) {
  if (!['--check','--transfer'].includes(mode)) throw Error('Select --check or --transfer');
  const transfer=mode==='--transfer';
  if (transfer && (!env.FOUNDER_STORE_SYNC_KEY?.trim() || env.FOUNDER_TRANSFER_APPROVED!=='true'))
    throw Error('Transfer not authorized');
  let token=await identity(env,send);
  let issued=Date.now();
  async function post(url,key,data,timeout) {
    const res=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify(data)});
    if(!res.ok) throw Error((url===store?'Store':'CRM')+' HTTP '+res.status);
    return res.json();
  }
  if ((await post(store,token,{mode:'check'},30000)).configured!==true)
    throw Error('Configuration not confirmed');
  if(!transfer) return {configured:true};
  const asOf=new Date().toISOString(), orders=[], ids=new Set();
  let after=null;
  for (;;) {
    if(Date.now()-issued>180000){ token=await identity(env,send); issued=Date.now(); }
    const result=await post(store,token,{mode:'page',after},30000);
    if(!Array.isArray(result.orders)||result.orders.length>100) throw Error('Invalid page');
    if(!result.orders.length) break;
    for(const row of result.orders){
      if(!row?.id || ids.has(String(row.id))) throw Error('Duplicate or missing order');
      after=String(row.id);
      ids.add(after);
      orders.push(row);
    }
  }
  if (!orders.length) throw Error('Empty export withheld');
  const ack=await post(receiver,env.FOUNDER_STORE_SYNC_KEY,{orders,asOf},120000);
  if(ack.orders!==orders.length || ack.asOf!==asOf) throw Error('Unconfirmed import. Reconcile before retry.');
  return {confirmed:orders.length};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try { console.log(JSON.stringify(await run(process.argv[2]))); }
  catch (error) {
    const message=error?.message || '';
    console.error(/^(Store|CRM) HTTP [0-9]{3}$/.test(message)?message:'Founder job failed. Reconcile before retrying a transfer.');
    process.exitCode=1;
  }
}
