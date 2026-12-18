// Verified first-party review from a signed review link. The review is tied to
// the order, marked as a verified purchase and queued for moderation. When it is
// published, public.issue_honest_review_credit() adds R30 store credit for the
// order regardless of the rating.
import { createClient } from '@supabase/supabase-js';
import { readJsonBody } from './_shared/readJsonBody.js';
import { orderedProducts, verifyLifecycleToken } from '../supabase/functions/_shared/post-order.js';

export const config = { runtime: 'edge' };

const response = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(status === 429 ? { 'Retry-After': '60' } : {}) } });

const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
  const url = process.env.SUPABASE_URL, serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY, secret = process.env.LIFECYCLE_LINK_SECRET;
  if (!url || !serviceKey || !secret) return response({ error: 'Reviews are temporarily unavailable.' }, 503);

  let body: Record<string, unknown> | null;
  try {
    body = await readJsonBody(request, 8 * 1024) as Record<string, unknown> | null;
  } catch {
    return response({ error: 'This review link is invalid or expired.' }, 400);
  }
  const invalid = () => response({ error: 'This review link is invalid or expired.' }, 404);
  const claims = typeof body?.token === 'string' && body.token.length < 400
    ? await verifyLifecycleToken(body.token, secret, 'review')
    : null;
  if (!claims) return invalid();

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: order, error: orderError } = await admin.from('orders')
    .select('id, customer_email, customer_name, order_items, public_ref').eq('id', claims.orderId).maybeSingle();
  if (orderError) return response({ error: 'Reviews are temporarily unavailable.' }, 503);
  if (!order || !order.customer_email) return invalid();
  const products = orderedProducts(order.order_items).map((p) => ({ slug: p.slug, name: p.name }));
  const { data: existing } = await admin.from('customer_reviews').select('product_slug').eq('order_id', order.id);
  const reviewed = (existing ?? []).map((row) => row.product_slug as string | null);

  if (body?.action === 'context') {
    return response({
      firstName: typeof order.customer_name === 'string' ? order.customer_name.trim().split(/\s+/)[0] : null,
      products,
      reviewed,
    });
  }

  const productSlug = typeof body?.productSlug === 'string' && products.some((p) => p.slug === body!.productSlug) ? body.productSlug : null;
  const rating = Number(body?.rating);
  const review = text(body?.review, 2000);
  const displayName = text(body?.displayName, 80);
  const location = text(body?.location, 100) || null;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return response({ error: 'Choose a rating from 1 to 5 stars.' }, 400);
  if (review.length < 20) return response({ error: 'Please write at least 20 characters so your feedback is useful.' }, 400);
  if (displayName.length < 2) return response({ error: 'Please add the name to show with your review.' }, 400);
  if (body?.consentPublish !== true) return response({ error: 'Please confirm we may publish your review.' }, 400);
  if (body?.honest !== true) return response({ error: 'Please confirm your review is honest and about your own experience.' }, 400);

  const { data: allowed, error: limitError } = await admin.rpc('bump_community_rate', { _ip_hash: `order-review:${order.id}`, _limit: 10, _window_minutes: 10 });
  if (limitError || typeof allowed !== 'boolean') return response({ error: 'Reviews are temporarily unavailable.' }, 503);
  if (!allowed) return response({ error: 'Please wait a few minutes and try again.' }, 429);

  const { data: psa } = await admin.from('psa_orders').select('payment_reference').eq('order_id', order.id).maybeSingle();
  const { error: insertError } = await admin.from('customer_reviews').insert({
    display_name: displayName,
    email: String(order.customer_email).toLowerCase(),
    location,
    rating,
    review,
    product_type: products.find((p) => p.slug === productSlug)?.name ?? null,
    product_slug: productSlug,
    order_id: order.id,
    order_ref: (typeof psa?.payment_reference === 'string' ? psa.payment_reference : order.public_ref) ?? null,
    consent_publish: true,
    verified_purchase: true,
    status: 'pending',
  });
  if (insertError) {
    if (insertError.code === '23505') return response({ error: 'You’ve already reviewed this for this order. Thank you!' }, 409);
    return response({ error: 'We couldn’t save your review. Please try again.' }, 503);
  }
  return response({ ok: true });
}
