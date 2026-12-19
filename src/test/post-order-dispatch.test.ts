import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  dispatchDueTouchpoints,
  type DispatchStore,
  type OrderContext,
  type TouchpointPatch,
  type TouchpointRow,
} from '../../supabase/functions/_shared/post-order-dispatch';
import { verifyLifecycleToken } from '../../supabase/functions/_shared/post-order';

const ORDER_ID = '7f0c2a52-8a51-4b9e-9a77-2f0d5d0e8a11';
const SECRET = 's'.repeat(40);
const NOW = new Date('2027-01-10T08:00:00Z');
const ENABLED = { POST_ORDER_LIFECYCLE_ENABLED: 'true', LIFECYCLE_LINK_SECRET: SECRET };

function harness(rows: Partial<TouchpointRow>[], ctx: Partial<OrderContext> = {}, queueError: string | null = null) {
  const emails: Record<string, unknown>[] = [];
  const updates: { id: string; patch: TouchpointPatch }[] = [];
  const context: OrderContext = {
    order: {
      id: ORDER_ID, status: 'paid', user_id: null, customer_email: 'Thandi@Example.com', customer_name: 'Thandi Mokoena',
      customer_phone: '0821234567', public_ref: 'PSA-261218-ABCDEFGH',
      order_items: [{ kind: 'item', slug: 'rt3-reta', name: 'GGG-3', quantity: 1 }],
      ...(ctx.order ?? {}),
    },
    marketingConsent: ctx.marketingConsent ?? true,
    whatsappMarketingConsent: ctx.whatsappMarketingConsent ?? ctx.marketingConsent ?? false,
    whatsappConsent: ctx.whatsappConsent ?? false,
    paymentReference: ctx.paymentReference ?? 'PSA-AB12CD',
  };
  const store: DispatchStore = {
    isSuppressed: async () => false,
    dueTouchpoints: async () => rows.map((r, i) => ({ id: `tp-${i}`, order_id: ORDER_ID, touchpoint: 'delivered_guide', product_slug: null, attempt_count: 0, ...r }) as TouchpointRow),
    orderContext: async () => context,
    queueEmail: async (row) => { if (queueError) return { error: queueError }; emails.push(row); return { error: null }; },
    updateTouchpoint: async (id, patch) => { updates.push({ id, patch }); },
  };
  return { store, emails, updates };
}

describe('post-order dispatcher', () => {
  it('suppresses already queued WhatsApp after STOP and requires marketing consent for check-ins', async () => {
    const env = {...ENABLED, WHATSAPP_CLOUD_TOKEN:'test', WHATSAPP_PHONE_NUMBER_ID:'test', WHATSAPP_TEMPLATE_DAY3_CHECKIN:'test'};
    for (const marketingConsent of [true,false]) {
      const h = harness([{touchpoint:'day3_checkin'}],{whatsappConsent:true,marketingConsent});
      h.store.isSuppressed = vi.fn(async () => true);
      const send = vi.fn();
      await dispatchDueTouchpoints(h.store,env,NOW,send);
      expect(send).not.toHaveBeenCalled();
      expect(h.updates[0].patch.whatsapp_status).toBe(marketingConsent ? 'phone_opt_out' : 'not_allowed');
    }
  });
  it('does nothing until the lifecycle switch is on', async () => {
    const h = harness([{}]);
    const summary = await dispatchDueTouchpoints(h.store, {}, NOW);
    expect(summary).toMatchObject({ enabled: false, processed: 0 });
    expect(h.emails).toHaveLength(0);
  });

  it('queues the delivered guide email with the exact vial guide and the customer’s PSA reference', async () => {
    const h = harness([{ touchpoint: 'delivered_guide' }]);
    const summary = await dispatchDueTouchpoints(h.store, ENABLED, NOW);
    expect(summary).toMatchObject({ processed: 1, sent: 1 });
    expect(h.emails[0]).toMatchObject({ recipient_email: 'thandi@example.com', template: 'lifecycle_delivered_guide', idempotency_key: 'lifecycle:tp-0' });
    const payload = h.emails[0].payload as { subject: string; text: string };
    expect(payload.subject).toContain('PSA-AB12CD');
    expect(payload.text).toContain('https://peptide-south-africa.co.za/vial-guide/ggg-3-10mg');
    expect(h.updates[0].patch).toMatchObject({ status: 'sent', email_status: 'queued', whatsapp_status: 'not_allowed' });
  });

  it('sends review invites and supply checks only with marketing consent', async () => {
    const h = harness([{ touchpoint: 'review_invite' }, { touchpoint: 'supply_check' }, { touchpoint: 'day3_checkin' }], { marketingConsent: false });
    await dispatchDueTouchpoints(h.store, ENABLED, NOW);
    expect(h.emails.map((e) => e.template)).toEqual(['lifecycle_day3_checkin']);
    expect(h.updates.slice(0, 2).map((u) => u.patch.email_status)).toEqual(['no_consent', 'no_consent']);
  });

  it('puts signed, product-specific answer links in the supply check', async () => {
    const h = harness([{ touchpoint: 'supply_check' }]);
    await dispatchDueTouchpoints(h.store, ENABLED, NOW);
    const text = (h.emails[0].payload as { text: string }).text;
    const link = text.match(/Less than 2 weeks: (\S+)/)?.[1];
    expect(link).toMatch(/^https:\/\/www\.peptide-south-africa\.com\/supply-check\?t=.+&a=under_2_weeks$/);
    const token = decodeURIComponent(new URL(link!).searchParams.get('t')!);
    expect(await verifyLifecycleToken(token, SECRET, 'supply', NOW.getTime())).toMatchObject({ orderId: ORDER_ID, productSlug: 'rt3-reta' });
  });

  it('re-asks the supply question only about the product the customer answered for', async () => {
    const h = harness([{ touchpoint: 'supply_check', product_slug: 'bpc-tb500-blend' }], { order: { order_items: [{ kind: 'item', slug: 'rt3-reta' }, { kind: 'item', slug: 'bpc-tb500-blend' }] } as OrderContext['order'] });
    await dispatchDueTouchpoints(h.store, ENABLED, NOW);
    const text = (h.emails[0].payload as { text: string }).text;
    expect(text).toContain('BPC/TB-500 Blend 10 mg:');
    expect(text).not.toContain('GGG-3 10 mg:');
  });

  it('skips link-bearing messages when the link secret is missing', async () => {
    const h = harness([{ touchpoint: 'review_invite' }]);
    await dispatchDueTouchpoints(h.store, { POST_ORDER_LIFECYCLE_ENABLED: 'true' }, NOW);
    expect(h.emails).toHaveLength(0);
    expect(h.updates[0].patch).toMatchObject({ status: 'skipped', email_status: 'link_secret_missing' });
  });

  it('reminds about the exact product the customer said is running low', async () => {
    const h = harness([{ touchpoint: 'supply_reminder', product_slug: 'rt3-reta' }]);
    await dispatchDueTouchpoints(h.store, ENABLED, NOW);
    expect((h.emails[0].payload as { text: string }).text).toContain('https://www.peptide-south-africa.com/product/rt3-reta?utm_source=psa_lifecycle&utm_medium=email&utm_campaign=reorder_rt3-reta');
  });

  it('keeps WhatsApp off until configured, then sends to opted-in customers', async () => {
    const off = harness([{ touchpoint: 'delivered_guide' }], { whatsappConsent: true });
    await dispatchDueTouchpoints(off.store, ENABLED, NOW);
    expect(off.updates[0].patch.whatsapp_status).toBe('whatsapp_not_configured');

    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.9' }] }), { status: 200 }));
    const on = harness([{ touchpoint: 'delivered_guide' }], { whatsappConsent: true });
    await dispatchDueTouchpoints(on.store, { ...ENABLED, WHATSAPP_CLOUD_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_TEMPLATE_DELIVERED_GUIDE: 'psa_delivered_guide' }, NOW, fetchImpl as unknown as typeof fetch);
    expect(on.updates[0].patch).toMatchObject({ status: 'sent', whatsapp_status: 'sent', whatsapp_message_id: 'wamid.9' });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(['Thandi', expect.stringContaining('utm_medium=whatsapp')]);
  });

  it('retries a failed email queue with backoff, then marks it failed', async () => {
    const h = harness([{ touchpoint: 'delivered_guide', attempt_count: 0 }, { touchpoint: 'day3_checkin', attempt_count: 4 }], {}, 'connection reset');
    const summary = await dispatchDueTouchpoints(h.store, ENABLED, NOW);
    expect(summary).toMatchObject({ retried: 1, failed: 1 });
    expect(h.updates[0].patch).toMatchObject({ status: 'scheduled', attempt_count: 1, due_at: '2027-01-10T09:00:00.000Z' });
    expect(h.updates[1].patch).toMatchObject({ status: 'failed', attempt_count: 5 });
  });

  it('treats an already-queued email as done and skips closed orders', async () => {
    const dup = harness([{}], {}, 'duplicate key value violates unique constraint');
    await dispatchDueTouchpoints(dup.store, ENABLED, NOW);
    expect(dup.updates[0].patch.status).toBe('sent');
    const closed = harness([{}], { order: { status: 'refunded' } as OrderContext['order'] });
    await dispatchDueTouchpoints(closed.store, ENABLED, NOW);
    expect(closed.updates[0].patch).toMatchObject({ status: 'skipped', email_status: 'order_closed' });
  });

  it('requires the cron secret and the database schedule mirrors the shared schedule', () => {
    const fn = readFileSync('supabase/functions/post-order-dispatcher/index.ts', 'utf8');
    expect(fn).toContain("req.headers.get('x-cron-secret')");
    const sql = readFileSync('supabase/schemas/public/post_order_onboarding.sql', 'utf8');
    expect(sql).toContain("('delivered_guide', 0), ('day3_checkin', 3), ('day7_plan', 7), ('review_invite', 14), ('supply_check', 21)");
    const migration = readFileSync('supabase/migrations/20261218200000_post_order_onboarding.sql', 'utf8');
    expect(migration).toContain(sql.slice(sql.indexOf('create table public.post_order_touchpoints'),sql.indexOf('create or replace function public.issue_honest_review_credit')));
  });
});
