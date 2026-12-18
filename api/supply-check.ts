// Records a customer's answer to "how much do you have left?" from a signed
// supply-check link, then schedules the next touchpoint from that answer only.
import { createClient } from '@supabase/supabase-js';
import { readJsonBody } from './_shared/readJsonBody.js';
import {
  isSupplyAnswer,
  orderedProducts,
  supplyNextStep,
  verifyLifecycleToken,
} from '../supabase/functions/_shared/post-order.js';

export const config = { runtime: 'edge' };

const response = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(status === 429 ? { 'Retry-After': '60' } : {}) } });

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
  const url = process.env.SUPABASE_URL, serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY, secret = process.env.LIFECYCLE_LINK_SECRET;
  if (!url || !serviceKey || !secret) return response({ error: 'Supply check is temporarily unavailable.' }, 503);

  let body: { token?: unknown; answer?: unknown; channel?: unknown } | null;
  try {
    body = await readJsonBody(request, 2048) as typeof body;
  } catch {
    return response({ error: 'This link is invalid or expired.' }, 400);
  }
  const invalid = () => response({ error: 'This link is invalid or expired.' }, 404);
  const claims = typeof body?.token === 'string' && body.token.length < 400
    ? await verifyLifecycleToken(body.token, secret, 'supply')
    : null;
  if (!claims || !claims.productSlug) return invalid();

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: order, error: orderError } = await admin.from('orders').select('id, order_items').eq('id', claims.orderId).maybeSingle();
  if (orderError) return response({ error: 'Supply check is temporarily unavailable.' }, 503);
  if (!order) return invalid();
  const product = orderedProducts(order.order_items).find((p) => p.slug === claims.productSlug);
  if (!product) return invalid();

  // Context request: no answer yet, just show the question.
  if (body?.answer === undefined) return response({ product: { slug: product.slug, name: product.name } });
  if (!isSupplyAnswer(body.answer)) return response({ error: 'Choose one of the answers.' }, 400);

  const { data: allowed, error: limitError } = await admin.rpc('bump_community_rate', { _ip_hash: `supply-check:${order.id}`, _limit: 20, _window_minutes: 10 });
  if (limitError || typeof allowed !== 'boolean') return response({ error: 'Supply check is temporarily unavailable.' }, 503);
  if (!allowed) return response({ error: 'Please wait a few minutes and try again.' }, 429);

  const now = new Date();
  const next = supplyNextStep(body.answer, now);
  const channel = body.channel === 'whatsapp' ? 'whatsapp' : 'email';
  const { error: insertError } = await admin.from('supply_check_responses').insert({
    order_id: order.id, product_slug: product.slug, answer: body.answer, channel,
    next_action: next.action, next_at: next.at ? next.at.toISOString() : null,
  });
  if (insertError) return response({ error: 'We couldn’t save your answer. Please try again.' }, 503);

  // The latest answer wins: cancel any pending supply messages for this product.
  await admin.from('post_order_touchpoints').update({ status: 'cancelled', processed_at: now.toISOString() })
    .eq('order_id', order.id).eq('status', 'scheduled').in('touchpoint', ['supply_check', 'supply_reminder']).eq('product_slug', product.slug);

  if (next.action !== 'reorder') {
    const touchpoint = next.action === 'remind' ? 'supply_reminder' : 'supply_check';
    const { data: last } = await admin.from('post_order_touchpoints').select('sequence')
      .eq('order_id', order.id).eq('touchpoint', touchpoint).eq('product_slug', product.slug)
      .order('sequence', { ascending: false }).limit(1).maybeSingle();
    const sequence = (typeof last?.sequence === 'number' ? last.sequence : 0) + 1;
    if (sequence > 50) return response({ action: next.action, product: { slug: product.slug, name: product.name }, at: null });
    const { error: scheduleError } = await admin.from('post_order_touchpoints').insert({
      order_id: order.id, touchpoint, product_slug: product.slug, sequence, due_at: next.at.toISOString(),
    });
    if (scheduleError) return response({ error: 'We couldn’t save your answer. Please try again.' }, 503);
  }

  return response({
    action: next.action,
    at: next.at ? next.at.toISOString() : null,
    product: { slug: product.slug, name: product.name },
    reorderUrl: product.reorderUrl,
  });
}
