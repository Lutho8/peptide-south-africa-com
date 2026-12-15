import { createRemoteJWKSet, jwtVerify } from 'jose';

const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'));
const repo = 'Lutho8/peptide-south-africa-com';
const workflow = repo + '/.github/workflows/founder-store-sync.yml@refs/heads/main';
const origin = 'https://eutszmrsukoqqeilzrbv.supabase.co';
const fields = ['id','user_id','customer_name','customer_email','status','paid_at','total','order_items'];
const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control':'private, no-store', 'Vary':'Authorization' }
});

// Check-only jobs can never read order rows, even if their request body changes.
export function createHandler(resolveKeys, env, requestStore) {
  return async function handle(request) {
    if (request.method !== 'POST') return reply({error:'Method not allowed'},405);
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) return reply({error:'Unauthorized'},401);
    let claims;
    try {
      ({payload:claims} = await jwtVerify(token,resolveKeys,{
        issuer, audience:'psa-founder-store', algorithms:['RS256'],
        requiredClaims:['exp','nbf','iat'], maxTokenAge:'5m', clockTolerance:5
      }));
    } catch { return reply({error:'Unauthorized'},401); }
    if (claims.repository !== repo || claims.repository_id !== '1248593271' ||
        claims.repository_owner_id !== '216901634' || claims.workflow_ref !== workflow ||
        claims.ref !== 'refs/heads/main' || claims.event_name !== 'workflow_dispatch' ||
        claims.runner_environment !== 'github-hosted' ||
        !['founder-check','founder-protected'].includes(claims.environment))
      return reply({error:'Forbidden'},403);
    let body;
    try { body = await request.json(); } catch { return reply({error:'Invalid request'},400); }
    if (env.VERCEL_ENV !== 'production' || env.VERCEL_PROJECT_ID !== 'prj_5BvjL0zY2hVAdlhpJ9DXYedY9MsQ' ||
        ![origin,origin+'/'].includes(env.SUPABASE_URL) || !env.SUPABASE_SERVICE_ROLE_KEY?.trim())
      return reply({error:'Runtime configuration unavailable'},503);
    if (body?.mode === 'check') return reply({configured:true});
    if (body?.mode !== 'page' || claims.environment !== 'founder-protected')
      return reply({error:'Transfer not authorized'},403);
    const {after} = body;
    if (after !== null && !/^[0-9a-zA-Z_-]{1,100}$/.test(typeof after==='string'?after:''))
      return reply({error:'Invalid cursor'},400);
    const url = new URL('/rest/v1/orders',origin);
    url.search = new URLSearchParams({select:fields.join(','),currency:'eq.ZAR',order:'id.asc',limit:'100'});
    if (after !== null) url.searchParams.set('id','gt.'+after);
    try {
      const key = env.SUPABASE_SERVICE_ROLE_KEY;
      const response = await requestStore(url,{
        headers:{apikey:key,Authorization:'Bearer '+key},
        redirect:'error',signal:AbortSignal.timeout(20000)
      });
      if (!response.ok) throw Error();
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length>100) throw Error();
      return reply({orders:rows.map(row=>Object.fromEntries(fields.map(f=>[f,row[f]])))});
    } catch { return reply({error:'Store read failed'},502); }
  };
}
export default { fetch:createHandler(keys,process.env,fetch) };
