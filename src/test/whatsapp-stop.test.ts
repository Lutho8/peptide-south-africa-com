import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import {describe,expect,it,vi} from 'vitest';
import {toWhatsAppNumber} from '../../supabase/functions/_shared/whatsapp-cloud';

describe('WhatsApp STOP receiver', () => {
  it('records a signed STOP for the configured number and ignores other accounts', async () => {
    const env = {WHATSAPP_APP_SECRET:'test-secret',WHATSAPP_PHONE_NUMBER_ID:'1234'};
    const upsert = vi.fn(async () => ({error:null}));
    let handler!: (request:Request) => Promise<Response>;
    const source = readFileSync('supabase/functions/whatsapp-stop/index.ts','utf8').replace(/^import .*;\r?\n/gm,'');
    vm.runInNewContext(ts.transpile(source,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}),{
      Deno:{serve:(fn:typeof handler)=>{handler=fn;},env:{get:(key:keyof typeof env)=>env[key]}},
      URL,Response,TextDecoder,TextEncoder,crypto:globalThis.crypto,toWhatsAppNumber,
      createClient:()=>({from:()=>({upsert})})
    });
    const webhook = (id:string,secret:string) => {
      const body=JSON.stringify({entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:id},
        messages:[{type:'text',from:'27821234567',text:{body:' stop '}}]}}]}]});
      return new Request('https://example.invalid/webhook',{method:'POST',body,headers:{
        'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(body).digest('hex')
      }});
    };
    expect((await handler(webhook('1234','other'))).status).toBe(403);
    expect((await handler(webhook('other',env.WHATSAPP_APP_SECRET))).status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
    expect((await handler(webhook('1234',env.WHATSAPP_APP_SECRET))).status).toBe(200);
    expect(upsert).toHaveBeenCalledWith([{phone:'27821234567'}],{onConflict:'phone',ignoreDuplicates:true});
  });
});
