import { createClient } from 'npm:@supabase/supabase-js@2';
import { toWhatsAppNumber } from '../_shared/whatsapp-cloud.ts';

Deno.serve(async req => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const verify = Deno.env.get('WHATSAPP_WEBHOOK_VERIFY_TOKEN');
    return verify && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === verify
      ? new Response(url.searchParams.get('hub.challenge')) : new Response(null, { status: 403 });
  }
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const secret = Deno.env.get('WHATSAPP_APP_SECRET');
  const phoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  if (!secret || !phoneId) return new Response(null, { status: 503 });
  const signature = req.headers.get('x-hub-signature-256')?.match(/^sha256=([0-9a-f]{64})$/)?.[1];
  if (!signature) return new Response(null, { status: 403 });
  const bytes = await req.arrayBuffer();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
  const mac = Uint8Array.from(signature.match(/../g)!, x => parseInt(x,16));
  if (!await crypto.subtle.verify('HMAC', key, mac, bytes)) return new Response(null, { status: 403 });
  const payload = JSON.parse(new TextDecoder().decode(bytes));
  const phones = new Set<string>();
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages' || change.value?.metadata?.phone_number_id !== phoneId) continue;
      for (const message of change.value.messages ?? []) {
        if (message.type !== 'text' || message.text?.body?.trim().toUpperCase() !== 'STOP') continue;
        const phone = toWhatsAppNumber(message.from);
        if (phone) phones.add(phone);
      }
    }
  }
  if (phones.size) {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { error } = await db.from('whatsapp_suppressions').upsert(Array.from(phones,phone => ({phone})), {onConflict:'phone',ignoreDuplicates:true});
    if (error) return new Response(null,{status:503});
  }
  return new Response('OK');
});
