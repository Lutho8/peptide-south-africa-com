// Post-order onboarding: vial guide links, lifecycle copy, supply-check
// scheduling and signed customer links. Pure functions shared by the Vercel
// API routes, the Supabase edge functions and the tests. Copy gives measuring
// help and reorder links only; it never sets an amount or schedule.

export const STORE_URL = 'https://www.peptide-south-africa.com';
export const TRACKER_URL = 'https://peptide-south-africa.co.za';
export const REVIEW_CREDIT_ZAR = 30;

/** Store product slug → tracker vial guide. Add a row when a new guide ships. */
export const VIAL_GUIDES_BY_PRODUCT_SLUG: Record<string, { guideSlug: string; name: string }> = {
  'rt3-reta': { guideSlug: 'ggg-3-10mg', name: 'GGG-3 10 mg' },
  'bpc-tb500-blend': { guideSlug: 'bpc-tb500-blend-10mg', name: 'BPC/TB-500 Blend 10 mg' },
  'tz2-tirz': { guideSlug: 'tz-2-10mg', name: 'TZ-2 10 mg' },
  tesamorelin: { guideSlug: 'tesamorelin-5mg', name: 'Tesamorelin 5 mg' },
  kpv: { guideSlug: 'kpv-5mg', name: 'KPV 5 mg' },
  klow80: { guideSlug: 'klow-80mg', name: 'KLOW 80 mg' },
  'mots-c': { guideSlug: 'mots-c-10mg', name: 'MOTS-C 10 mg' },
  'ss-31': { guideSlug: 'ss-31-10mg', name: 'SS-31 10 mg' },
  'ghk-cu-50mg': { guideSlug: 'ghk-cu-50mg', name: 'GHK-Cu 50 mg' },
  selank: { guideSlug: 'selank-10mg', name: 'Selank 10 mg' },
  semax: { guideSlug: 'semax-10mg', name: 'Semax 10 mg' },
  epitalon: { guideSlug: 'epitalon-10mg', name: 'Epitalon 10 mg' },
  pinealon: { guideSlug: 'pinealon-10mg', name: 'Pinealon 10 mg' },
};

export const TOUCHPOINTS = ['delivered_guide', 'day3_checkin', 'day7_plan', 'review_invite', 'supply_check', 'supply_reminder'] as const;
export type Touchpoint = typeof TOUCHPOINTS[number];

/** Scheduled from shipments.delivered_at. Mirrored in public.schedule_post_order_touchpoints(). */
export const DELIVERY_SCHEDULE: { touchpoint: Touchpoint; offsetDays: number }[] = [
  { touchpoint: 'delivered_guide', offsetDays: 0 },
  { touchpoint: 'day3_checkin', offsetDays: 3 },
  { touchpoint: 'day7_plan', offsetDays: 7 },
  { touchpoint: 'review_invite', offsetDays: 14 },
  { touchpoint: 'supply_check', offsetDays: 21 },
];

/** Promotional or solicitation messages: sent only with the matching opt-in. */
export const CONSENT_REQUIRED_TOUCHPOINTS: ReadonlySet<Touchpoint> = new Set(['review_invite', 'supply_check', 'supply_reminder']);

export const SUPPLY_ANSWERS = {
  more_than_4_weeks: 'More than 4 weeks',
  two_to_4_weeks: '2–4 weeks',
  under_2_weeks: 'Less than 2 weeks',
  reorder_now: 'I’d like to reorder now',
} as const;
export type SupplyAnswer = keyof typeof SUPPLY_ANSWERS;
export const isSupplyAnswer = (value: unknown): value is SupplyAnswer =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(SUPPLY_ANSWERS, value);

const DAY = 24 * 60 * 60 * 1000;

/**
 * We only know when a customer is running low when they tell us. Each answer
 * schedules the next useful message; nothing is inferred from order dates.
 */
export function supplyNextStep(answer: SupplyAnswer, now = new Date()):
  | { action: 'reask'; at: Date }
  | { action: 'remind'; at: Date }
  | { action: 'reorder'; at: null } {
  switch (answer) {
    case 'more_than_4_weeks': return { action: 'reask', at: new Date(now.getTime() + 21 * DAY) };
    case 'two_to_4_weeks': return { action: 'remind', at: new Date(now.getTime() + 10 * DAY) };
    case 'under_2_weeks': return { action: 'remind', at: new Date(now.getTime() + 1 * DAY) };
    case 'reorder_now': return { action: 'reorder', at: null };
  }
}

export interface OrderLineItem {
  kind?: string;
  slug?: string;
  slugs?: string[];
  name?: string;
  variantLabel?: string | null;
  is_accessory?: boolean;
}

export interface OrderedProduct {
  slug: string;
  name: string;
  guideUrl: string | null;
  reorderUrl: string;
}

const utm = (medium: string, campaign: string) =>
  `utm_source=psa_lifecycle&utm_medium=${encodeURIComponent(medium)}&utm_campaign=${encodeURIComponent(campaign)}`;

export const vialGuideUrl = (guideSlug: string, medium = 'email') =>
  `${TRACKER_URL}/vial-guide/${guideSlug}?${utm(medium, `guide_${guideSlug}`)}`;

export const reorderUrl = (productSlug: string, medium = 'email') =>
  `${STORE_URL}/product/${productSlug}?${utm(medium, `reorder_${productSlug}`)}`;

/** Unique, non-accessory products in an order, with guide links where a guide exists. */
export function orderedProducts(items: unknown, medium = 'email'): OrderedProduct[] {
  if (!Array.isArray(items)) return [];
  const seen = new Map<string, OrderedProduct>();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as OrderLineItem;
    if (item.is_accessory) continue;
    const slugs = item.kind === 'mix_bundle' && Array.isArray(item.slugs) ? item.slugs : [item.slug];
    for (const slug of slugs) {
      if (typeof slug !== 'string' || !/^[a-z0-9-]{1,80}$/.test(slug) || seen.has(slug)) continue;
      const guide = VIAL_GUIDES_BY_PRODUCT_SLUG[slug];
      const name = guide?.name ?? (item.kind !== 'mix_bundle' && typeof item.name === 'string' ? item.name.slice(0, 120) : slug);
      seen.set(slug, {
        slug,
        name,
        guideUrl: guide ? vialGuideUrl(guide.guideSlug, medium) : null,
        reorderUrl: reorderUrl(slug, medium),
      });
    }
  }
  return [...seen.values()];
}

/** Adds the vial guide links to an existing plain-text email, above the sign-off. */
export function appendVialGuideSection(text: string, items: unknown): string {
  const guides = orderedProducts(items).filter((p) => p.guideUrl);
  if (guides.length === 0) return text;
  const section = [
    'Your vial guide:',
    'Before you mix anything, open the step-by-step guide for your vial. It shows how much water to add and exactly where to draw to on your syringe.',
    ...guides.map((p) => `- ${p.name}: ${p.guideUrl}`),
    '',
  ];
  const lines = text.split('\n');
  const signOff = lines.findIndex((line) => line.startsWith('— '));
  if (signOff === -1) return [...lines, '', ...section].join('\n');
  return [...lines.slice(0, signOff), ...section, ...lines.slice(signOff)].join('\n');
}

export interface LifecycleContext {
  customerName: string | null;
  orderReference: string;
  products: OrderedProduct[];
  /** Supply-check answer links per product slug. */
  supplyLinks?: Record<string, Record<SupplyAnswer, string>>;
  /** For supply_reminder: the product the customer said is running low. */
  productSlug?: string | null;
  reviewUrl?: string | null;
  trustpilotUrl?: string | null;
  googleReviewUrl?: string | null;
}

const SIGN_OFF = ['', 'Questions? Reply to this email or WhatsApp us, and quote your order number.', '', '— Peptide South Africa'];

export function lifecycleEmail(touchpoint: Touchpoint, ctx: LifecycleContext): { subject: string; text: string } | null {
  const hi = `Hi${ctx.customerName ? ' ' + ctx.customerName.split(/\s+/)[0] : ''},`;
  const guides = ctx.products.filter((p) => p.guideUrl);
  const guideLines = guides.map((p) => `- ${p.name}: ${p.guideUrl}`);
  switch (touchpoint) {
    case 'delivered_guide':
      if (!guides.length) return null;
      return {
        subject: `Your order ${ctx.orderReference} has arrived: start with your vial guide`,
        text: [
          hi, '',
          'Your order has been delivered. Before you mix anything, open the guide for your vial. It walks you through mixing and measuring one step at a time, and works out where to draw to on your syringe.',
          '', ...guideLines,
          '', 'It takes about 10 minutes the first time. Keep the vial in the fridge once it’s mixed.',
          ...SIGN_OFF,
        ].join('\n'),
      };
    case 'day3_checkin':
      if (!guides.length) return null;
      return {
        subject: 'How did the mixing go?',
        text: [
          hi, '',
          'Just checking in. If anything was unclear, like the water volume, the syringe markings, or a vial that stayed cloudy, reply to this email and we’ll help you sort it out.',
          '', 'Your guide is always here:', ...guideLines,
          ...SIGN_OFF,
        ].join('\n'),
      };
    case 'day7_plan':
      if (!guides.length) return null;
      return {
        subject: 'Keep your plan in one place',
        text: [
          hi, '',
          'Record your plan in the free PSA Tracker. Your amounts, dates and vial details stay saved, so you never have to work them out again.',
          '', `Open the tracker: ${TRACKER_URL}/?${utm('email', 'day7_plan')}`,
          '', 'Your vial guide:', ...guideLines,
          ...SIGN_OFF,
        ].join('\n'),
      };
    case 'supply_check': {
      const blocks = ctx.products.flatMap((p) => {
        const links = ctx.supplyLinks?.[p.slug];
        if (!links) return [];
        return ['', `${p.name}:`, ...(Object.keys(SUPPLY_ANSWERS) as SupplyAnswer[]).map((a) => `- ${SUPPLY_ANSWERS[a]}: ${links[a]}`)];
      });
      if (!blocks.length) return null;
      return {
        subject: 'Quick question: how much do you have left?',
        text: [
          hi, '',
          'Tap the answer that fits. We’ll only remind you when it’s actually useful, and never guess when you’ll run out.',
          ...blocks,
          ...SIGN_OFF,
        ].join('\n'),
      };
    }
    case 'supply_reminder': {
      const product = ctx.products.find((p) => p.slug === ctx.productSlug);
      if (!product) return null;
      return {
        subject: `Time to restock ${product.name}?`,
        text: [
          hi, '',
          `You told us you were getting low on ${product.name}. Reorder the same product here:`,
          product.reorderUrl,
          '', 'Already sorted? Ignore this email. We won’t send another reminder for this order.',
          ...SIGN_OFF,
        ].join('\n'),
      };
    }
    case 'review_invite': {
      if (!ctx.reviewUrl) return null;
      const external = [
        ctx.trustpilotUrl ? `- Trustpilot: ${ctx.trustpilotUrl}` : null,
        ctx.googleReviewUrl ? `- Google: ${ctx.googleReviewUrl}` : null,
      ].filter((line): line is string => !!line);
      return {
        subject: `Tell us honestly how it went (R${REVIEW_CREDIT_ZAR} store credit)`,
        text: [
          hi, '',
          `Leave an honest review of your order on our website and we’ll add R${REVIEW_CREDIT_ZAR} store credit for your next order.`,
          'Good or bad, the credit is the same. We only ask that it’s true and about your own experience.',
          '', `Write your review: ${ctx.reviewUrl}`,
          '', `Reviews that receive credit are marked “Received R${REVIEW_CREDIT_ZAR} store credit” when published.`,
          ...(external.length ? [
            '', 'You’re also welcome to review us on these sites. Their rules don’t allow rewards, so there’s no credit for these:',
            ...external,
          ] : []),
          ...SIGN_OFF,
        ].join('\n'),
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Signed customer links (supply-check answers, verified reviews)

export type LifecyclePurpose = 'supply' | 'review';
export interface LifecycleTokenClaims {
  orderId: string;
  productSlug: string | null;
  purpose: LifecyclePurpose;
  issuedAt: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64url = (input: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) throw new Error('Invalid token');
  const value = input.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(value.padEnd(Math.ceil(value.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
};
async function hmacKey(secret: string) {
  if (!secret || secret.length < 32) throw new Error('Lifecycle links are not configured');
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signLifecycleToken(
  claims: { orderId: string; productSlug: string | null; purpose: LifecyclePurpose },
  secret: string,
  now = Date.now(),
): Promise<string> {
  if (!UUID.test(claims.orderId)) throw new Error('Invalid order');
  if (claims.productSlug !== null && !/^[a-z0-9-]{1,80}$/.test(claims.productSlug)) throw new Error('Invalid product');
  const issued = Math.floor(now / 1000);
  const payload = ['l1', claims.purpose, claims.orderId.toLowerCase(), claims.productSlug ?? '-', String(issued)].join('.');
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(payload));
  return `${payload}.${b64url(new Uint8Array(signature))}`;
}

export async function verifyLifecycleToken(token: string, secret: string, purpose: LifecyclePurpose, now = Date.now()): Promise<LifecycleTokenClaims | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 6 || parts[0] !== 'l1' || parts[1] !== purpose || !UUID.test(parts[2]) || !/^\d{10}$/.test(parts[4])) return null;
    if (parts[3] !== '-' && !/^[a-z0-9-]{1,80}$/.test(parts[3])) return null;
    const issued = Number(parts[4]);
    const current = Math.floor(now / 1000);
    if (issued > current + 300 || current - issued > TOKEN_MAX_AGE_SECONDS) return null;
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64url(parts[5]), new TextEncoder().encode(parts.slice(0, 5).join('.')));
    if (!valid) return null;
    return { orderId: parts[2], productSlug: parts[3] === '-' ? null : parts[3], purpose, issuedAt: issued };
  } catch {
    return null;
  }
}

export const supplyAnswerUrl = (token: string, answer: SupplyAnswer) =>
  `${STORE_URL}/supply-check?t=${encodeURIComponent(token)}&a=${answer}`;

export const verifiedReviewUrl = (token: string) => `${STORE_URL}/reviews?t=${encodeURIComponent(token)}`;
