import { validateStorefrontRequest } from "../_shared/catalog-release.ts";
// Creates a storefront order for direct EFT payment into the Capitec business account.
// EFT order initialisation. The frontend submits price-free product, variant,
// quantity and bundle selections. This function recomputes the payable amount,
// creates both order records, and rejects invalid/stale selections.
// It mirrors the order into psa_orders (payment_method='eft_capitec',
// payment_status='awaiting_eft', payment_reference='PSA-XXXXXX'), enqueues the EFT
// instruction email, and returns the bank details for the instructions page.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { PRICING, quoteCheckout, variantPrice } from '../_shared/pricing.ts';
import { validatePetsFulfilment } from '../_shared/pets-fulfilment.ts';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
// Crockford base32 without I/L/O/U
const REF_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function generateReference() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes)out += REF_ALPHABET[b % REF_ALPHABET.length];
  return `PSA-${out}`;
}
// Guest orders come only from the storefront server. Supabase now injects the
// new sb_secret key here, while the storefront still sends the legacy
// service-role JWT, so an exact string match alone rejected every guest order.
// verify_jwt = true means the gateway has already checked this JWT's signature;
// we then require the service_role claim for this project. The separate
// x-checkout-store-secret check above still applies.
function isTrustedStorefrontServer(authHeader: string, serviceRoleKey: string): boolean {
  const token = authHeader.slice('Bearer '.length);
  if (token === serviceRoleKey) return true;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const claims = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(parts[1].length / 4) * 4, '=')));
    const projectRef = new URL(Deno.env.get('SUPABASE_URL') ?? '').hostname.split('.')[0];
    return claims?.role === 'service_role' && claims?.iss === 'supabase' && claims?.ref === projectRef;
  } catch {
    return false;
  }
}
Deno.serve(async (req)=>{
  if (req.method === 'OPTIONS') return new Response('ok', {
    headers: corsHeaders
  });
  try {
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!serviceRoleKey) return json({
      error: 'Checkout is temporarily unavailable. Please try again.',
      code: 'CHECKOUT_NOT_CONFIGURED'
    }, 503);
    const checkoutStoreSecret = Deno.env.get('CHECKOUT_STORE_SECRET');
    if (!checkoutStoreSecret || req.headers.get('x-checkout-store-secret') !== checkoutStoreSecret) return json({
      error: 'This checkout endpoint is available only through an approved storefront.',
      code: 'TRUSTED_ORIGIN_REQUIRED'
    }, 403);
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return json({
      error: 'Your session has expired. Please sign in again.',
      code: 'AUTH_REQUIRED'
    }, 401);
    const body = await req.json().catch(()=>({}));
    const guestOrder = body?.guestOrder === true;
    let userId: string | null = null;
    if (guestOrder) {
      if (!isTrustedStorefrontServer(authHeader, serviceRoleKey)) return json({error:'Invalid guest checkout',code:'AUTH_REQUIRED'},401);
    } else {
      const supabase = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: authHeader } } });
      const { data: userData, error: userErr } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
      if (userErr || !userData?.user) return json({error:'Your session has expired. Please sign in again.',code:'AUTH_REQUIRED'},401);
      userId = userData.user.id;
    }
    const accountName = Deno.env.get('EFT_ACCOUNT_NAME');
    const accountNumber = Deno.env.get('EFT_ACCOUNT_NUMBER');
    const branchCode = Deno.env.get('EFT_BRANCH_CODE');
    if (!accountName || !accountNumber || !branchCode) {
      return json({
        error: 'EFT payments not configured yet. Please try again shortly.',
      code: 'EFT_NOT_CONFIGURED'
      }, 503);
    }
    const { requestId, orderId: requestedOrderId, selections, firstName, lastName, email, fulfilment, partnerAttribution } = body ?? {};
    if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return json({ error: 'invalid checkout request', code: 'BAD_REQUEST' }, 400);
    }
    if (!email || typeof email !== 'string') return json({
      error: 'email required',
      code: 'BAD_REQUEST'
    }, 400);
    const isPetsRequest = Array.isArray(selections) && selections.length > 0 && selections.every((s) => s?.kind === "item" && typeof s.slug === "string" && s.slug.startsWith("pets-"));
    if (!isPetsRequest) {
      try { validateStorefrontRequest(body); } catch (error) { return json({ error: error instanceof Error ? error.message : "Invalid offer", code: "CATALOGUE_OR_DISCOUNT_CHANGED" }, 409); }
    }
    let quote;
    try {
      quote = quoteCheckout(selections);
    } catch (error) {
      return json({
        error: error instanceof Error ? error.message : 'Invalid cart selection',
        code: 'INVALID_CART'
      }, 400);
    }
    const petsCheckout = Array.isArray(selections) && selections.some((selection)=>
      selection?.kind === 'item' && typeof selection?.slug === 'string' && selection.slug.startsWith('pets-')
    );
    let fulfilmentRow = null;
    if (petsCheckout) {
      if (!userId) return json({error:'Please sign in for Pets checkout',code:'AUTH_REQUIRED'},401);
      try {
        fulfilmentRow = validatePetsFulfilment(fulfilment, userId, String(email));
      } catch (error) {
        return json({
          error: error instanceof Error ? error.message : 'Invalid delivery details',
          code: 'INVALID_FULFILMENT'
        }, 400);
      }
    }
    // Service-role client is the only writer of the price-bearing order row.
    const admin = createClient(Deno.env.get('SUPABASE_URL'), serviceRoleKey);
    const orderPayload = {
      user_id: userId,
      checkout_request_id: requestId,
      total: quote.total,
      discount_code: null,
      status: 'pending',
      currency: PRICING.currency,
      order_description: quote.description,
      shipping_country: PRICING.shipping.country,
      shipping_method: PRICING.shipping.method,
      shipping_cost: quote.shipping,
      shipping_currency: PRICING.currency,
      free_shipping_applied: quote.freeShippingApplied
    };
    if (requestedOrderId != null && (typeof requestedOrderId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedOrderId))) {
      return json({ error: 'invalid existing order', code: 'BAD_REQUEST' }, 400);
    }
    let orderQuery = admin.from('orders')
      .select('id, user_id, total, currency, order_description, review_credit_id, status');
    orderQuery = requestedOrderId
      ? orderQuery.eq('id', requestedOrderId)
      : orderQuery.eq('checkout_request_id', requestId);
    let { data: order, error: orderLookupErr } = await orderQuery.maybeSingle();
    if (orderLookupErr) {
      console.error('authoritative order lookup failed:', orderLookupErr.message);
      return json({ error: 'Order could not be created. Please try again.' }, 500);
    }
    if (!order && requestedOrderId) {
      return json({ error: 'Existing order could not be verified.', code: 'ORDER_NOT_FOUND' }, 404);
    }
    if (!order) {
      const inserted = await admin.from('orders').insert(orderPayload)
        .select('id, user_id, total, currency, order_description, review_credit_id, status').single();
      order = inserted.data;
      if (inserted.error && (inserted.error as { code?: string }).code === '23505') {
        const raced = await admin.from('orders')
          .select('id, user_id, total, currency, order_description, review_credit_id, status')
          .eq('checkout_request_id', requestId)
          .maybeSingle();
        order = raced.data;
        orderLookupErr = raced.error;
      } else {
        orderLookupErr = inserted.error;
      }
    }
    if (orderLookupErr || !order) {
      console.error('authoritative order insert failed:', orderLookupErr?.message);
      return json({ error: 'Order could not be created. Please try again.' }, 500);
    }
    const requestMatches = order.user_id === userId
      && String(order.currency).toUpperCase() === PRICING.currency
      && (!order.review_credit_id || ['pending','paid'].includes(order.status))
      && Math.abs(Number(order.total) - (quote.total - (order.review_credit_id ? 30 : 0))) <= 0.01
      && String(order.order_description ?? '') === quote.description;
    if (!requestMatches) {
      return json({ error: 'Checkout request conflicts with an earlier cart.', code: 'ORDER_CONFLICT' }, 409);
    }
    const orderId = order.id;
    const storedTotal = Number(order.total);
    if (fulfilmentRow) {
      const { error: fulfilmentErr } = await admin.from('order_fulfilment_details').upsert({
        ...fulfilmentRow,
        order_id: orderId
      }, { onConflict: 'order_id' });
      if (fulfilmentErr) {
        console.error('order fulfilment insert failed:', fulfilmentErr.message);
        return json({ error: 'Delivery details could not be saved. Please try again.' }, 500);
      }
    }
    const { data: existingOrder, error: existingOrderErr } = await admin.from('psa_orders').select('order_id, user_id, order_total, payment_method, payment_reference').eq('order_id', orderId).maybeSingle();
    if (existingOrderErr) {
      console.error('psa_orders idempotency lookup failed:', existingOrderErr.message);
      return json({
        error: 'Order could not be prepared for EFT. Please try again.'
      }, 500);
    }
    if (existingOrder) {
      const sameOrder = existingOrder.user_id === userId && existingOrder.payment_method === 'eft_capitec' && Math.abs(Number(existingOrder.order_total) - storedTotal) <= 0.01 && typeof existingOrder.payment_reference === 'string' && existingOrder.payment_reference.length > 0;
      if (!sameOrder) {
        return json({
          error: 'Order already has payment details that do not match this request.',
          code: 'ORDER_CONFLICT'
        }, 409);
      }
      return json({
        ok: true,
        order_id: orderId,
        amount: storedTotal,
        payment_reference: existingOrder.payment_reference,
        bank: {
          account_name: accountName,
          bank: 'Capitec Business',
          account_number: accountNumber,
          branch_code: branchCode,
          reference: existingOrder.payment_reference
        }
      });
    }
    // Freeze attribution before a payable EFT record or instructions exist.
    if (!petsCheckout && partnerAttribution?.code) {
      const code = String(partnerAttribution.code).trim().toUpperCase();
      const campaign = partnerAttribution.campaign == null ? null : String(partnerAttribution.campaign).trim();
      const method = ['entered_code','referral_click','qr'].includes(partnerAttribution.method) ? partnerAttribution.method : 'referral_click';
      if (/^[A-Z0-9_-]{3,80}$/.test(code) && (!campaign || /^[a-z0-9][a-z0-9_-]{0,63}$/.test(campaign))) {
        const { error: attributionError } = await admin.rpc('freeze_partner_attribution', {
          p_order_id: orderId, p_programme_key: 'wellness_b2b', p_referral_code: code,
          p_campaign_key: campaign, p_method: method, p_storefront: 'main',
          p_commissionable_value_cents: Math.round((Number(quote.subtotal) - (order.review_credit_id ? 30 : 0) - selections.reduce((sum, line) => sum + (line.kind === "item" && line.slug === "bac-water-bacteriostatic" ? variantPrice(line.slug, line.variantLabel) * line.quantity : 0), 0)) * 100),
          p_policy_version: 'wellness-b2b-v2.0-2026-10-27',
          p_click_id: method === 'entered_code' ? null : partnerAttribution.click_id ?? null
        });
        if (attributionError) {
          console.error('Partner attribution could not be frozen');
          return json({ error: 'Referral could not be saved. Please retry checkout.', code: 'PARTNER_UNAVAILABLE' }, 503);
        }
      } else {
        return json({ error: 'Invalid partner referral.', code: 'PARTNER_CODE_INVALID' }, 400);
      }
    }
    // Generate a unique payment reference (retry on psa_orders.payment_reference conflict).
    let paymentReference = '';
    for(let attempt = 0; attempt < 5; attempt++){
      const candidate = generateReference();
      const { data: existing } = await admin.from('psa_orders').select('order_id').eq('payment_reference', candidate).limit(1).maybeSingle();
      if (!existing) {
        paymentReference = candidate;
        break;
      }
    }
    if (!paymentReference) return json({
      error: 'could not allocate payment reference'
    }, 500);
    // Mirror into psa_orders (order_id carries the storefront order UUID).
    const { error: psaErr } = await admin.from('psa_orders').insert({
      order_id: orderId,
      unified_order_id: orderId,
      user_id: userId,
      customer_email: String(email).slice(0, 200),
      line_items: order.order_description ?? null,
      order_total: storedTotal,
      payment_method: 'eft_capitec',
      payment_status: 'awaiting_eft',
      payment_reference: paymentReference
    });
    if (psaErr) {
      console.error('psa_orders insert failed:', psaErr.message);
      return json({
        error: 'Order could not be prepared for EFT. Please try again.'
      }, 500);
    }
    const customerName = [
      firstName,
      lastName
    ].filter(Boolean).join(' ').trim() || null;
    const bank = {
      account_name: accountName,
      bank: 'Capitec Business',
      account_number: accountNumber,
      branch_code: branchCode,
      reference: paymentReference
    };
    // EFT instruction email. psa-mailer has no 'order_eft_instructions' template yet, but
    // its _default renderer uses payload.subject / payload.text — so we send both the
    // structured fields and a pre-rendered subject/text. Gap noted for a dedicated template.
    const amountFormatted = `R${storedTotal.toFixed(2)}`;
    const storefrontName = petsCheckout ? 'Peptides4Pets' : 'Peptide South Africa';
    const dispatchLine = petsCheckout
      ? `Once the matching deposit is verified, we'll confirm your order and queue it for local courier dispatch.`
      : `Once the matching deposit is verified, we'll confirm your order and dispatch it in secure, protective packaging. Delivery takes 1–2 business days once your payment clears.`;
    const eftText = [
      `Hi${customerName ? ' ' + customerName : ''},`,
      ``,
      `Thanks for your order. To complete it, please make an EFT of ${amountFormatted} to:`,
      ``,
      `Account name: ${accountName}`,
      `Bank: Capitec Business`,
      `Account number: ${accountNumber}`,
      `Branch code: ${branchCode}`,
      `Reference: ${paymentReference}`,
      ``,
      `Use the reference exactly as shown so our team can verify the matching bank deposit.`,
      ...(guestOrder && typeof body.trackingUrl === 'string' && body.trackingUrl.startsWith('https://www.peptide-south-africa.com/track-order#') ? ['', `Track your order: ${body.trackingUrl}`] : []),
      dispatchLine,
      ``,
      `— ${storefrontName}`
    ].join('\n');
    const { error: mailErr } = await admin.from('email_outbox').insert({
      user_id: userId,
      recipient_email: String(email).slice(0, 200),
      template: 'order_eft_instructions',
      payload: {
        order_id: orderId,
        order_reference: paymentReference,
        customer_name: customerName,
        items: order.order_description ?? null,
        total: storedTotal,
        currency: 'ZAR',
        storefront: petsCheckout ? 'pets' : 'main',
        bank,
        subject: `EFT payment instructions — ${amountFormatted} · ref ${paymentReference}`,
        text: eftText
      },
      idempotency_key: `eft_instructions:${orderId}`,
      status: 'queued',
      send_at: new Date().toISOString()
    });
    if (mailErr && !mailErr.message.includes('duplicate')) {
      await admin.from('integration_logs').insert({
        integration: 'eft',
        action: 'create-order',
        status: 'eft_instructions_enqueue_failed',
        payload: {
          orderId,
          error: mailErr.message
        }
      });
    }
    await admin.from('integration_logs').insert({
      integration: 'eft',
      action: 'create-order',
      status: 'awaiting_eft',
      payload: {
        orderId,
        paymentReference,
        amount: storedTotal
      }
    });
    return json({
      ok: true,
      order_id: orderId,
      amount: storedTotal,
      payment_reference: paymentReference,
      bank
    });
  } catch (err) {
    console.error('eft-create-order error:', err);
    return json({
      error: 'EFT order initialisation failed. Please try again.'
    }, 500);
  }
});
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json'
    }
  });
}
