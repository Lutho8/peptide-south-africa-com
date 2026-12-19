// Post-order dispatcher: sends due post-order touchpoints (vial guide, check-ins,
// review invite, supply check, supply reminder) by queueing plain-text emails in
// email_outbox and, for opted-in customers, WhatsApp templates. Run every 15 min
// via pg_cron with the shared x-cron-secret (scheduler state lives outside git).
// Disabled unless POST_ORDER_LIFECYCLE_ENABLED=true.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CHECKOUT_CONSENT_STATEMENTS } from '../_shared/checkout-consent.ts';
import { dispatchDueTouchpoints, type DispatchStore } from '../_shared/post-order-dispatch.ts';

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  const provided = req.headers.get('x-cron-secret') ?? '';
  if (!cronSecret || provided !== cronSecret) return new Response('unauthorized', { status: 401 });

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const store: DispatchStore = {
    async isSuppressed(phone) {
      if (!phone) return true;
      const {data,error} = await supabase.rpc('whatsapp_is_suppressed',{p_phone:phone});
      if (error || typeof data !== 'boolean') throw new Error('suppression_lookup_unavailable');
      return data;
    },
    async dueTouchpoints(nowIso, limit) {
      const { data, error } = await supabase
        .from('post_order_touchpoints')
        .select('id, order_id, touchpoint, product_slug, attempt_count')
        .eq('status', 'scheduled')
        .lte('due_at', nowIso)
        .order('due_at', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return data ?? [];
    },
    async orderContext(orderId) {
      const { data: order } = await supabase
        .from('orders')
        .select('id, status, user_id, customer_email, customer_name, customer_phone, public_ref, order_items')
        .eq('id', orderId)
        .maybeSingle();
      if (!order) return null;
      const { data: consent } = await supabase
        .from('checkout_consents')
        .select('marketing_consent, whatsapp_consent, statements')
        .eq('order_id', orderId)
        .maybeSingle();
      const { data: psa } = await supabase
        .from('psa_orders')
        .select('payment_reference')
        .eq('order_id', orderId)
        .maybeSingle();
      return {
        order,
        marketingConsent: consent?.marketing_consent === true,
        whatsappMarketingConsent: consent?.marketing_consent === true && consent?.statements?.whatsappMarketingVersion === "2026-12-19" && consent?.statements?.marketing === CHECKOUT_CONSENT_STATEMENTS.marketing,
        whatsappConsent: consent?.whatsapp_consent === true,
        paymentReference: typeof psa?.payment_reference === 'string' ? psa.payment_reference : null,
      };
    },
    async queueEmail(row) {
      const { error } = await supabase.from('email_outbox').insert({ ...row, status: 'queued', send_at: new Date().toISOString() });
      return { error: error ? `${error.code ?? ''} ${error.message}`.trim() : null };
    },
    async updateTouchpoint(id, patch) {
      const { error } = await supabase.from('post_order_touchpoints').update(patch).eq('id', id);
      if (error) console.error('touchpoint update failed', id, error.code);
    },
  };

  try {
    const summary = await dispatchDueTouchpoints(store, Deno.env.toObject());
    return Response.json({ ok: true, ...summary });
  } catch (error) {
    console.error('post-order-dispatcher error', error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: 'Internal server error' }, { status: 500 });
  }
});
