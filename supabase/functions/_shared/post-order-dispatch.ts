// Core of the post-order-dispatcher edge function, kept free of Deno and
// Supabase imports so it can be tested with an in-memory store.
//
// Safety rails:
// - Nothing runs unless POST_ORDER_LIFECYCLE_ENABLED === 'true'.
// - Review invites and supply messages need marketing consent (email) or
//   WhatsApp consent (WhatsApp). Guide and check-in messages are order service.
// - WhatsApp stays off until the Cloud API token, phone number id and an
//   approved template per touchpoint are configured.
// - Signed links need LIFECYCLE_LINK_SECRET; without it those messages are skipped.

import {
  CONSENT_REQUIRED_TOUCHPOINTS,
  lifecycleEmail,
  orderedProducts,
  reorderUrl,
  signLifecycleToken,
  STORE_URL,
  SUPPLY_ANSWERS,
  supplyAnswerUrl,
  verifiedReviewUrl,
  type SupplyAnswer,
  type Touchpoint,
} from './post-order.ts';
import { toWhatsAppNumber, sendWhatsAppTemplate, whatsAppConfig, type WhatsAppSendResult } from './whatsapp-cloud.ts';

export interface TouchpointRow {
  id: string;
  order_id: string;
  touchpoint: Touchpoint;
  product_slug: string | null;
  attempt_count: number;
}

export interface OrderContext {
  order: {
    id: string;
    status: string | null;
    user_id: string | null;
    customer_email: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    public_ref: string | null;
    order_items: unknown;
  };
  marketingConsent: boolean;
  whatsappConsent: boolean;
  whatsappMarketingConsent: boolean;
  paymentReference: string | null;
}

export interface TouchpointPatch {
  status: 'scheduled' | 'sent' | 'skipped' | 'failed';
  email_status?: string | null;
  whatsapp_status?: string | null;
  whatsapp_message_id?: string | null;
  attempt_count: number;
  last_error?: string | null;
  processed_at?: string | null;
  due_at?: string;
}

export interface DispatchStore {
  isSuppressed(phone: string): Promise<boolean>;
  dueTouchpoints(nowIso: string, limit: number): Promise<TouchpointRow[]>;
  orderContext(orderId: string): Promise<OrderContext | null>;
  queueEmail(row: {
    user_id: string | null;
    recipient_email: string;
    template: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<{ error: string | null }>;
  updateTouchpoint(id: string, patch: TouchpointPatch): Promise<void>;
}

export interface DispatchSummary {
  enabled: boolean;
  processed: number;
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
}

const MAX_ATTEMPTS = 5;
const CLOSED_ORDER_STATUSES = new Set(['cancelled', 'canceled', 'refunded', 'failed', 'voided']);

export async function dispatchDueTouchpoints(
  store: DispatchStore,
  env: Record<string, string | undefined>,
  now = new Date(),
  fetchImpl: typeof fetch = fetch,
  limit = 100,
): Promise<DispatchSummary> {
  const summary: DispatchSummary = { enabled: env.POST_ORDER_LIFECYCLE_ENABLED === 'true', processed: 0, sent: 0, skipped: 0, retried: 0, failed: 0 };
  if (!summary.enabled) return summary;

  const linkSecret = env.LIFECYCLE_LINK_SECRET && env.LIFECYCLE_LINK_SECRET.length >= 32 ? env.LIFECYCLE_LINK_SECRET : null;
  const rows = await store.dueTouchpoints(now.toISOString(), limit);

  for (const row of rows) {
    summary.processed++;
    const attempt = row.attempt_count + 1;
    const skip = async (reason: string) => {
      summary.skipped++;
      await store.updateTouchpoint(row.id, { status: 'skipped', email_status: reason, attempt_count: attempt, processed_at: now.toISOString() });
    };

    const ctx = await store.orderContext(row.order_id);
    if (!ctx) { await skip('order_not_found'); continue; }
    if (ctx.order.status && CLOSED_ORDER_STATUSES.has(ctx.order.status)) { await skip('order_closed'); continue; }

    const needsLinks = row.touchpoint === 'supply_check' || row.touchpoint === 'review_invite';
    if (needsLinks && !linkSecret) { await skip('link_secret_missing'); continue; }

    const consentRequired = CONSENT_REQUIRED_TOUCHPOINTS.has(row.touchpoint);
    const emailAllowed = !!ctx.order.customer_email && (!consentRequired || ctx.marketingConsent);
    const whatsappAllowed = ctx.whatsappConsent && !!ctx.order.customer_phone && (row.touchpoint === "delivered_guide" || ctx.whatsappMarketingConsent);
    if (!emailAllowed && !whatsappAllowed) { await skip(consentRequired ? 'no_consent' : 'no_contact'); continue; }

    const orderReference = ctx.paymentReference || ctx.order.public_ref || 'your order';
    let emailStatus: string | null = emailAllowed ? null : 'not_allowed';
    let whatsapp: WhatsAppSendResult | null = null;
    let retryError: string | null = null;

    try {
      // ---- Email
      if (emailAllowed) {
        const allProducts = orderedProducts(ctx.order.order_items, 'email');
        // A re-asked supply check is about one product; the first one covers the whole order.
        const products = row.touchpoint === 'supply_check' && row.product_slug
          ? allProducts.filter((p) => p.slug === row.product_slug)
          : allProducts;
        const supplyLinks: Record<string, Record<SupplyAnswer, string>> = {};
        let reviewUrl: string | null = null;
        if (row.touchpoint === 'supply_check' && linkSecret) {
          for (const product of products) {
            const token = await signLifecycleToken({ orderId: ctx.order.id, productSlug: product.slug, purpose: 'supply' }, linkSecret, now.getTime());
            supplyLinks[product.slug] = Object.fromEntries(
              (Object.keys(SUPPLY_ANSWERS) as SupplyAnswer[]).map((answer) => [answer, supplyAnswerUrl(token, answer)]),
            ) as Record<SupplyAnswer, string>;
          }
        }
        if (row.touchpoint === 'review_invite' && linkSecret) {
          reviewUrl = verifiedReviewUrl(await signLifecycleToken({ orderId: ctx.order.id, productSlug: null, purpose: 'review' }, linkSecret, now.getTime()));
        }
        const email = lifecycleEmail(row.touchpoint, {
          customerName: ctx.order.customer_name,
          orderReference,
          products,
          supplyLinks,
          productSlug: row.product_slug,
          reviewUrl,
          trustpilotUrl: env.TRUSTPILOT_REVIEW_URL || null,
          googleReviewUrl: env.GOOGLE_REVIEW_URL || null,
        });
        if (!email) {
          emailStatus = 'no_content';
        } else {
          const { error } = await store.queueEmail({
            user_id: ctx.order.user_id,
            recipient_email: ctx.order.customer_email!.toLowerCase(),
            template: `lifecycle_${row.touchpoint}`,
            payload: { order_id: ctx.order.id, touchpoint: row.touchpoint, product_slug: row.product_slug, order_reference: orderReference, subject: email.subject, text: email.text },
            idempotency_key: `lifecycle:${row.id}`,
          });
          if (error && !/duplicate/i.test(error)) throw new Error(`email_queue_failed: ${error}`);
          emailStatus = 'queued';
        }
      }

      // ---- WhatsApp
      if (whatsappAllowed) {
        const config = whatsAppConfig(env, row.touchpoint);
        if ('reason' in config) {
          whatsapp = { status: 'disabled', reason: config.reason };
        } else {
          const link = await whatsappLink(row, ctx, linkSecret, now);
          if (!link) {
            whatsapp = { status: 'disabled', reason: 'no_content' };
          } else if (await store.isSuppressed(toWhatsAppNumber(ctx.order.customer_phone) ?? '')) {
            whatsapp = {status:'disabled', reason:'phone_opt_out'};
          } else {
            const firstName = ctx.order.customer_name?.trim().split(/\s+/)[0] || 'there';
            whatsapp = await sendWhatsAppTemplate(
              { to: ctx.order.customer_phone!, template: config.template, language: config.language, bodyParams: [firstName, link] },
              config,
              fetchImpl,
            );
          }
        }
      }
    } catch (error) {
      retryError = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    }

    if (retryError) {
      if (attempt >= MAX_ATTEMPTS) {
        summary.failed++;
        await store.updateTouchpoint(row.id, { status: 'failed', attempt_count: attempt, last_error: retryError, processed_at: now.toISOString() });
      } else {
        summary.retried++;
        await store.updateTouchpoint(row.id, { status: 'scheduled', attempt_count: attempt, last_error: retryError, due_at: new Date(now.getTime() + attempt * 60 * 60 * 1000).toISOString() });
      }
      continue;
    }

    const delivered = emailStatus === 'queued' || whatsapp?.status === 'sent';
    if (delivered) summary.sent++; else summary.skipped++;
    await store.updateTouchpoint(row.id, {
      status: delivered ? 'sent' : 'skipped',
      email_status: emailStatus,
      whatsapp_status: whatsapp ? (whatsapp.status === 'disabled' ? whatsapp.reason : whatsapp.status) : (whatsappAllowed ? null : 'not_allowed'),
      whatsapp_message_id: whatsapp?.status === 'sent' ? whatsapp.messageId : null,
      last_error: whatsapp?.status === 'failed' ? whatsapp.error : null,
      attempt_count: attempt,
      processed_at: now.toISOString(),
    });
  }
  return summary;
}

/** The single link a WhatsApp template carries for each touchpoint. */
async function whatsappLink(row: TouchpointRow, ctx: OrderContext, linkSecret: string | null, now: Date): Promise<string | null> {
  const products = orderedProducts(ctx.order.order_items, 'whatsapp');
  switch (row.touchpoint) {
    case 'delivered_guide':
    case 'day3_checkin':
    case 'day7_plan':
      return products.find((p) => p.guideUrl)?.guideUrl ?? null;
    case 'supply_check': {
      const product = row.product_slug ? products.find((p) => p.slug === row.product_slug) : products[0];
      if (!product || !linkSecret) return null;
      const token = await signLifecycleToken({ orderId: ctx.order.id, productSlug: product.slug, purpose: 'supply' }, linkSecret, now.getTime());
      return `${STORE_URL}/supply-check?t=${encodeURIComponent(token)}`;
    }
    case 'supply_reminder':
      return row.product_slug ? reorderUrl(row.product_slug, 'whatsapp') : null;
    case 'review_invite':
      if (!linkSecret) return null;
      return verifiedReviewUrl(await signLifecycleToken({ orderId: ctx.order.id, productSlug: null, purpose: 'review' }, linkSecret, now.getTime()));
  }
}
