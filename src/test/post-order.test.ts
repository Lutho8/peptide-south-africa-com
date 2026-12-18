import { describe, expect, it, vi } from 'vitest';
import {
  appendVialGuideSection,
  DELIVERY_SCHEDULE,
  lifecycleEmail,
  orderedProducts,
  signLifecycleToken,
  supplyAnswerUrl,
  supplyNextStep,
  SUPPLY_ANSWERS,
  verifyLifecycleToken,
  type SupplyAnswer,
} from '../../supabase/functions/_shared/post-order';
import { sendWhatsAppTemplate, toWhatsAppNumber, whatsAppConfig } from '../../supabase/functions/_shared/whatsapp-cloud';

const ORDER_ID = '7f0c2a52-8a51-4b9e-9a77-2f0d5d0e8a11';
const SECRET = 'x'.repeat(40);
const items = [
  { kind: 'item', slug: 'rt3-reta', sku: 'RTT-GGG-10', name: 'GGG-3', variantLabel: '1 vial', quantity: 1 },
  { kind: 'item', slug: 'bpc-tb500-blend', sku: 'RTT-BTB-10', name: 'BPC/TB-500 Blend', quantity: 2 },
  { kind: 'item', slug: 'bacteriostatic-water', name: 'Bacteriostatic water', quantity: 1, is_accessory: true },
  { kind: 'item', slug: 'cerebrolysin', name: 'Cerebrolysin 60 mg', quantity: 1 },
];

describe('ordered products and guide links', () => {
  it('links each vial with a guide to its exact guide and product, skipping accessories', () => {
    const products = orderedProducts(items);
    expect(products.map((p) => p.slug)).toEqual(['rt3-reta', 'bpc-tb500-blend', 'cerebrolysin']);
    expect(products[0].guideUrl).toBe('https://peptide-south-africa.co.za/vial-guide/ggg-3-10mg?utm_source=psa_lifecycle&utm_medium=email&utm_campaign=guide_ggg-3-10mg');
    expect(products[1].reorderUrl).toBe('https://www.peptide-south-africa.com/product/bpc-tb500-blend?utm_source=psa_lifecycle&utm_medium=email&utm_campaign=reorder_bpc-tb500-blend');
    expect(products[2].guideUrl).toBeNull();
  });

  it('adds the guide section to the order confirmation above the sign-off', () => {
    const text = appendVialGuideSection('Hi,\n\nConfirmed.\n\n— Peptide South Africa', items);
    expect(text).toMatch(/Your vial guide:[\s\S]*GGG-3 10 mg: https:\/\/peptide-south-africa\.co\.za\/vial-guide\/ggg-3-10mg[\s\S]*— Peptide South Africa$/);
    expect(text).not.toContain('cerebrolysin');
    expect(appendVialGuideSection('Hi', [{ slug: 'cerebrolysin' }])).toBe('Hi');
  });
});

it('maps every live catalogue peptide except Cerebrolysin to its vial guide', async () => {
  const { LIVE_CATALOG, BAC_SLUG } = await import('../../supabase/functions/_shared/catalog-release');
  const { VIAL_GUIDES_BY_PRODUCT_SLUG } = await import('../../supabase/functions/_shared/post-order');
  const live = Object.keys(LIVE_CATALOG).filter((slug) => slug !== BAC_SLUG && slug !== 'cerebrolysin').sort();
  expect(Object.keys(VIAL_GUIDES_BY_PRODUCT_SLUG).sort()).toEqual(live);
});

describe('lifecycle schedule and copy', () => {
  it('schedules guide, check-in, plan, review and supply check from delivery', () => {
    expect(DELIVERY_SCHEDULE).toEqual([
      { touchpoint: 'delivered_guide', offsetDays: 0 },
      { touchpoint: 'day3_checkin', offsetDays: 3 },
      { touchpoint: 'day7_plan', offsetDays: 7 },
      { touchpoint: 'review_invite', offsetDays: 14 },
      { touchpoint: 'supply_check', offsetDays: 21 },
    ]);
  });

  it('derives run-out timing only from the customer’s answer', () => {
    const now = new Date('2027-01-01T08:00:00Z');
    expect(supplyNextStep('more_than_4_weeks', now)).toEqual({ action: 'reask', at: new Date('2027-01-22T08:00:00Z') });
    expect(supplyNextStep('two_to_4_weeks', now)).toEqual({ action: 'remind', at: new Date('2027-01-11T08:00:00Z') });
    expect(supplyNextStep('under_2_weeks', now)).toEqual({ action: 'remind', at: new Date('2027-01-02T08:00:00Z') });
    expect(supplyNextStep('reorder_now', now)).toEqual({ action: 'reorder', at: null });
  });

  it('writes a delivered email with the vial guide and no dosing advice', () => {
    const email = lifecycleEmail('delivered_guide', { customerName: 'Thandi Mokoena', orderReference: 'PSA-AB12CD', products: orderedProducts(items) });
    expect(email?.subject).toBe('Your order PSA-AB12CD has arrived: start with your vial guide');
    expect(email?.text).toContain('Hi Thandi,');
    expect(email?.text).toContain('vial-guide/bpc-tb500-blend-10mg');
    expect(email?.text).not.toMatch(/\b(dose|dosing|inject|weight loss|healing)\b/i);
  });

  it('skips guide emails for orders without a guided vial', () => {
    expect(lifecycleEmail('delivered_guide', { customerName: null, orderReference: 'PSA-1', products: orderedProducts([{ slug: 'cerebrolysin', name: 'Cerebrolysin' }]) })).toBeNull();
  });

  it('asks the supply question with one link per answer per product', () => {
    const products = orderedProducts(items).slice(0, 1);
    const links = Object.fromEntries((Object.keys(SUPPLY_ANSWERS) as SupplyAnswer[]).map((a) => [a, supplyAnswerUrl('tok', a)])) as Record<SupplyAnswer, string>;
    const email = lifecycleEmail('supply_check', { customerName: null, orderReference: 'PSA-1', products, supplyLinks: { 'rt3-reta': links } });
    expect(email?.text).toContain('- Less than 2 weeks: https://www.peptide-south-africa.com/supply-check?t=tok&a=under_2_weeks');
    expect(email?.text).toContain('never guess when you’ll run out');
  });

  it('offers R30 for an honest first-party review only, and never rewards Trustpilot or Google', () => {
    const email = lifecycleEmail('review_invite', {
      customerName: null, orderReference: 'PSA-1', products: [],
      reviewUrl: 'https://www.peptide-south-africa.com/reviews?t=tok',
      trustpilotUrl: 'https://www.trustpilot.com/evaluate/example', googleReviewUrl: 'https://g.page/r/example/review',
    });
    expect(email?.text).toContain('Good or bad, the credit is the same.');
    expect(email?.text).toContain('Received R30 store credit');
    expect(email?.text).toMatch(/Their rules don’t allow rewards, so there’s no credit for these:\n- Trustpilot: .*\n- Google: /);
    expect(lifecycleEmail('review_invite', { customerName: null, orderReference: 'PSA-1', products: [] })).toBeNull();
  });
});

describe('signed lifecycle links', () => {
  it('round-trips claims and rejects tampering, wrong purpose and expiry', async () => {
    const now = Date.UTC(2027, 0, 1);
    const token = await signLifecycleToken({ orderId: ORDER_ID, productSlug: 'rt3-reta', purpose: 'supply' }, SECRET, now);
    expect(await verifyLifecycleToken(token, SECRET, 'supply', now)).toMatchObject({ orderId: ORDER_ID, productSlug: 'rt3-reta', purpose: 'supply' });
    expect(await verifyLifecycleToken(token, SECRET, 'review', now)).toBeNull();
    expect(await verifyLifecycleToken(token.replace('rt3-reta', 'kpv'), SECRET, 'supply', now)).toBeNull();
    expect(await verifyLifecycleToken(token, 'y'.repeat(40), 'supply', now)).toBeNull();
    expect(await verifyLifecycleToken(token, SECRET, 'supply', now + 91 * 86400_000)).toBeNull();
    await expect(signLifecycleToken({ orderId: ORDER_ID, productSlug: null, purpose: 'review' }, 'short')).rejects.toThrow();
  });
});

describe('WhatsApp Cloud sender', () => {
  it('stays disabled until token, phone number id and template are configured', () => {
    expect(whatsAppConfig({}, 'supply_check')).toEqual({ ok: false, reason: 'whatsapp_not_configured' });
    expect(whatsAppConfig({ WHATSAPP_CLOUD_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1' }, 'supply_check')).toEqual({ ok: false, reason: 'whatsapp_template_not_configured' });
    expect(whatsAppConfig({ WHATSAPP_CLOUD_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_TEMPLATE_SUPPLY_CHECK: 'psa_supply_check' }, 'supply_check')).toMatchObject({ ok: true, template: 'psa_supply_check' });
  });

  it('normalises SA mobiles and sends an approved template', async () => {
    expect(toWhatsAppNumber('082 123 4567')).toBe('27821234567');
    expect(toWhatsAppNumber('+27 82 123 4567')).toBe('27821234567');
    expect(toWhatsAppNumber('021 123 4567')).toBeNull();
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 }));
    const result = await sendWhatsAppTemplate({ to: '0821234567', template: 'psa_delivered_guide', bodyParams: ['Thandi'] }, { token: 't', phoneNumberId: '123' }, fetchImpl as unknown as typeof fetch);
    expect(result).toEqual({ status: 'sent', messageId: 'wamid.1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v21.0/123/messages');
    expect(JSON.parse(String(init.body))).toMatchObject({ to: '27821234567', type: 'template', template: { name: 'psa_delivered_guide' } });
  });
});
