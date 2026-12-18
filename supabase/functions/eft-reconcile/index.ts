// EFT reconciliation endpoint.
// Ingests Capitec bank deposits (parsed from bank notification emails or a manual CSV
// paste), dedupes them into bank_deposits, and auto-matches them against psa_orders
// rows with payment_status='awaiting_eft'. On match: order → complete + confirmation
// email + orders.status → 'paid' + Meta Purchase event (the only place Purchase fires
// from, since this is the point money is confirmed in the bank account).
// Auth: shared-secret header 'x-eft-secret' (timing-safe compare against EFT_RECONCILE_SECRET).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendMetaCapiEvent } from '../_shared/metaCapi.ts';
import { appendVialGuideSection } from '../_shared/post-order.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-eft-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Timing-safe string compare (pad to equal length, constant-time-ish XOR walk).
function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length, 1);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i % a.length) || 0) ^ (b.charCodeAt(i % b.length) || 0);
  }
  return diff === 0;
}

function normaliseRef(ref: unknown): string {
  return String(ref ?? '').replace(/\s+/g, '').toUpperCase();
}

function dedupeKey(amount: number, reference: string | null, receivedAt: string): string {
  const minute = receivedAt.slice(0, 16); // YYYY-MM-DDTHH:MM
  return `${amount.toFixed(2)}|${normaliseRef(reference)}|${minute}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const secret = Deno.env.get('EFT_RECONCILE_SECRET') || '';
  const provided = req.headers.get('x-eft-secret') || '';
  if (!secret || !safeEqual(provided, secret)) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const summary: {
    ok: boolean;
    inserted: number;
    duplicates: number;
    matched: number;
    still_unmatched: number;
    errors: string[];
    order_state?: {
      order_id: string;
      payment_reference: string | null;
      payment_status: string;
      payment_settled_at: string | null;
    } | null;
  } = { ok: true, inserted: 0, duplicates: 0, matched: 0, still_unmatched: 0, errors: [] };

  try {
    const body = await req.json().catch(() => ({}));
    const deposits = Array.isArray(body?.deposits) ? body.deposits : [];
    const verifyOrderId = body?.order_id != null ? String(body.order_id).trim() : '';
    const verifyReference = normaliseRef(body?.reference);

    // ── 1. Ingest with dedupe ───────────────────────────────────────────────
    for (const d of deposits) {
      const amount = Number(d?.amount);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const receivedAt = d?.received_at ? new Date(d.received_at).toISOString() : new Date().toISOString();
      const reference = d?.reference != null ? String(d.reference).slice(0, 100) : null;

      const { error } = await supabase.from('bank_deposits').insert({
        amount,
        reference,
        payer_name: d?.payer_name != null ? String(d.payer_name).slice(0, 200) : null,
        received_at: receivedAt,
        raw: d?.raw ?? d ?? null,
        source: 'capitec_email',
        dedupe_key: dedupeKey(amount, reference, receivedAt),
        status: 'unmatched',
      });
      if (error) {
        // 23505 unique violation → duplicate deposit
        if ((error as { code?: string }).code === '23505' || error.message.includes('duplicate')) {
          summary.duplicates++;
        } else {
          console.error('bank_deposits insert failed:', error.message);
        }
      } else {
        summary.inserted++;
      }
    }

    // ── 2. Match sweep over ALL unmatched deposits ──────────────────────────
    const submittedReferences = deposits
      .map((deposit: { reference?: unknown }) => deposit?.reference)
      .filter((reference: unknown): reference is string => typeof reference === 'string' && reference.length > 0);
    if (verifyReference) submittedReferences.push(String(body.reference));
    if (verifyOrderId) {
      const { data: target } = await supabase
        .from('psa_orders')
        .select('payment_reference')
        .eq('order_id', verifyOrderId)
        .maybeSingle();
      if (target?.payment_reference) submittedReferences.push(String(target.payment_reference));
    }

    let unmatchedQuery = supabase
      .from('bank_deposits')
      .select('id, amount, reference, payer_name, raw')
      .eq('status', 'unmatched');
    if (submittedReferences.length > 0) {
      unmatchedQuery = unmatchedQuery.in('reference', [...new Set(submittedReferences)]);
    }
    const { data: unmatched } = await unmatchedQuery;

    for (const dep of unmatched ?? []) {
      const ref = normaliseRef(dep.reference);
      if (!ref) { summary.still_unmatched++; continue; }

      const { data: orders, error: ordersError } = await supabase
        .from('psa_orders')
        .select('order_id, user_id, customer_email, line_items, order_total, payment_reference')
        .eq('payment_status', 'awaiting_eft')
        .eq('payment_reference', String(dep.reference));
      if (ordersError) {
        summary.errors.push(`order lookup: ${ordersError.message}`);
        summary.still_unmatched++;
        continue;
      }

      const order = (orders ?? []).find((o) => normaliseRef(o.payment_reference) === ref);
      if (!order) { summary.still_unmatched++; continue; }

      const expected = Number(order.order_total);
      const actual = Number(dep.amount);

      if (Math.abs(expected - actual) >= 0.01) {
        // Reference matches but amount doesn't → discrepancy record, deposit stays unmatched.
        await insertDiscrepancy(supabase, {
          order_id: order.order_id,
          expected_amount: expected,
          actual_amount: actual,
          reference: ref,
          deposit_id: dep.id,
        });
        summary.still_unmatched++;
        continue;
      }

      // ── Match: settle the order ─────────────────────────────────────────
      const now = new Date().toISOString();
      const { data: settled, error: settleError } = await supabase.rpc('settle_eft_order_atomic', {
        p_order_id: order.order_id, p_deposit_id: dep.id,
      });
      if (settleError || settled !== true) {
        console.error('Atomic EFT settlement failed:', settleError?.message ?? 'already settled or no longer matches');
        summary.errors.push(`settlement: ${settleError?.message ?? 'already settled or no longer matches'}`);
        summary.still_unmatched++;
        continue;
      }

      // Secret-authenticated synthetic payment smoke tests exercise the full
      // settlement path without corrupting production revenue attribution.
      const isSyntheticSmoke =
        dep.payer_name === 'PSA SYNTHETIC PAID ORDER SMOKE' &&
        dep.raw?.synthetic_test === true;

      // The only real-payment code path allowed to emit Meta's Purchase event: this runs
      // exactly once per order (guarded by the awaiting_eft → complete
      // transition above), only after a real bank deposit has settled it.
      if (!isSyntheticSmoke) {
        await sendMetaCapiEvent({
          eventName: 'Purchase',
          eventId: `purchase-${order.order_id}`,
          customData: { value: actual, currency: 'ZAR' },
          userData: { email: order.customer_email ?? undefined },
        });
      }

      // Order-confirmation email.
      const recipient = order.customer_email;
      if (recipient) {
        // Customers know their order by its payment reference (PSA-XXXXXX), never by
        // the internal UUID. The pre-rendered subject/text keep the customer-facing
        // copy in this repository.
        const orderReference = String(order.payment_reference || ref);
        const { data: storeOrder } = await supabase
          .from('orders')
          .select('customer_name, order_items')
          .eq('id', order.order_id)
          .maybeSingle();
        const customerName = typeof storeOrder?.customer_name === 'string' && storeOrder.customer_name.trim()
          ? storeOrder.customer_name.trim().slice(0, 120)
          : null;
        const { data: instructions } = await supabase
          .from('email_outbox')
          .select('payload')
          .eq('idempotency_key', `eft_instructions:${order.order_id}`)
          .maybeSingle();
        const pets = (instructions?.payload as { storefront?: unknown } | null)?.storefront === 'pets';
        const baseConfirmationText = orderConfirmationText({
          customerName,
          orderReference,
          total: Number(order.order_total),
          items: order.line_items,
          pets,
        });
        // Every PSA order with a guided vial gets the step-by-step guide link for that exact vial.
        const confirmationText = pets ? baseConfirmationText : appendVialGuideSection(baseConfirmationText, storeOrder?.order_items);
        const { error: mailErr } = await supabase.from('email_outbox').insert({
          user_id: order.user_id || null,
          recipient_email: recipient,
          template: 'order_confirmation',
          payload: {
            order_id: order.order_id,
            order_reference: orderReference,
            customer_name: customerName,
            items: order.line_items ?? null,
            total: order.order_total,
            currency: 'ZAR',
            subject: `Payment received: order ${orderReference} confirmed`,
            text: confirmationText,
          },
          idempotency_key: `order_confirmation:${order.order_id}`,
          status: 'queued',
          send_at: now,
        });
        if (mailErr && !mailErr.message.includes('duplicate')) {
          await supabase.from('integration_logs').insert({
            integration: 'eft', action: 'reconcile',
            status: 'order_confirmation_enqueue_failed',
            payload: { orderId: order.order_id, error: mailErr.message },
          });
        }
      }

      await supabase.from('integration_logs').insert({
        integration: 'eft', action: 'reconcile',
        status: 'matched',
        payload: { orderId: order.order_id, depositId: dep.id, amount: actual, reference: ref, synthetic_test: isSyntheticSmoke },
      });

      summary.matched++;
    }

    // Return the exact target's current state so the operator can verify the
    // result without relying on an unauthenticated storefront lookup.
    if (verifyOrderId || verifyReference) {
      let orderQuery = supabase
        .from('psa_orders')
        .select('order_id, payment_reference, payment_status, payment_settled_at')
        .limit(1);

      orderQuery = verifyOrderId
        ? orderQuery.eq('order_id', verifyOrderId)
        : orderQuery.ilike('payment_reference', verifyReference);

      const { data: verifiedOrder, error: verifyError } = await orderQuery.maybeSingle();
      if (verifyError) {
        console.error('psa_orders verification failed:', verifyError.message);
        return json({ ...summary, ok: false, error: 'order state verification failed' }, 500);
      }

      summary.order_state = verifiedOrder
        ? {
            order_id: String(verifiedOrder.order_id),
            payment_reference: verifiedOrder.payment_reference == null ? null : String(verifiedOrder.payment_reference),
            payment_status: String(verifiedOrder.payment_status),
            payment_settled_at: verifiedOrder.payment_settled_at == null ? null : String(verifiedOrder.payment_settled_at),
          }
        : null;
    }

    return json(summary);
  } catch (err) {
    console.error('eft-reconcile error:', err);
    await supabase.from('integration_logs').insert({
      integration: 'eft', action: 'reconcile',
      status: 'exception',
      payload: { error: err instanceof Error ? err.message : String(err) },
    });
    return json({ ...summary, ok: false, error: 'reconciliation failed' }, 500);
  }
});

// Best-effort discrepancy insert. psa_payment_discrepancies schema is not verified from
// this environment; we introspect a sample row when one exists and intersect payload
// keys, otherwise try the known candidate columns and fall back to integration_logs.
async function insertDiscrepancy(
  supabase: ReturnType<typeof createClient>,
  d: { order_id: string; expected_amount: number; actual_amount: number; reference: string; deposit_id: string },
) {
  const candidates: Record<string, unknown> = {
    order_id: d.order_id,
    expected_amount: d.expected_amount,
    actual_amount: d.actual_amount,
    reference: d.reference,
    deposit_id: d.deposit_id,
    status: 'open',
    source: 'eft_capitec',
    notes: `EFT amount mismatch: expected R${d.expected_amount.toFixed(2)}, received R${d.actual_amount.toFixed(2)} (ref ${d.reference})`,
  };

  let payload = candidates;
  try {
    const { data: sample } = await supabase.from('psa_payment_discrepancies').select('*').limit(1).maybeSingle();
    if (sample && typeof sample === 'object') {
      const keys = new Set(Object.keys(sample as Record<string, unknown>));
      payload = Object.fromEntries(Object.entries(candidates).filter(([k]) => keys.has(k)));
    }
  } catch { /* keep candidates */ }

  const { error } = await supabase.from('psa_payment_discrepancies').insert(payload);
  if (error) {
    await supabase.from('integration_logs').insert({
      integration: 'eft', action: 'reconcile',
      status: 'discrepancy_fallback',
      payload: { ...d, insert_error: error.message },
    });
  }
}

function orderConfirmationText(input: {
  customerName: string | null;
  orderReference: string;
  total: number;
  items: unknown;
  pets: boolean;
}): string {
  const lines: string[] = typeof input.items === 'string' && input.items.trim()
    ? input.items.split(/(?<=\bx\d+),\s*|\n/).map((line) => line.trim()).filter(Boolean).map((line) => `- ${line}`)
    : Array.isArray(input.items)
      ? input.items.flatMap((item) => {
          if (!item || typeof item !== 'object') return [];
          const row = item as Record<string, unknown>;
          const name = typeof row.name === 'string' ? row.name : typeof row.title === 'string' ? row.title : null;
          if (!name) return [];
          const variant = typeof row.variantLabel === 'string' && row.variantLabel ? ` (${row.variantLabel})` : '';
          const quantity = Number(row.quantity) > 0 ? Number(row.quantity) : 1;
          return [`- ${name}${variant} × ${quantity}`];
        })
      : [];
  const total = Number.isFinite(input.total)
    ? `R${input.total.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')}`
    : `R${String(input.total)}`;
  return [
    `Hi${input.customerName ? ' ' + input.customerName : ''},`,
    ``,
    `We've received your payment. Your order ${input.orderReference} is confirmed.`,
    ``,
    ...(lines.length ? ['Your order:', ...lines, ''] : []),
    `Total paid: ${total}`,
    ``,
    input.pets
      ? `We'll pack your order in secure, protective packaging and dispatch it with our local courier.`
      : `We dispatch every day from Cape Town in secure, protective packaging. Delivery takes 1–2 business days.`,
    `Please quote ${input.orderReference} if you contact us about this order.`,
    ``,
    `— ${input.pets ? 'Peptides4Pets' : 'Peptide South Africa'}`,
  ].join('\n');
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
