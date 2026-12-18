import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { verifyGuestTrackingTokenWithAnySecret } from './_shared/guestTracking.js';
import { readJsonBody } from './_shared/readJsonBody.js';

export const config = { runtime: 'edge' };

const maxBytes = 3 * 1024 * 1024;
const formats = [
  { prefix: '%PDF-', mime: 'application/pdf', extension: 'pdf' },
  { prefix: '\x89PNG\r\n\x1a\n', mime: 'image/png', extension: 'png' },
  { prefix: '\xff\xd8\xff', mime: 'image/jpeg', extension: 'jpg' },
];

export default async function handler(request: Request): Promise<Response> {
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.SUPABASE_URL;
  const unavailable = () => reply({ error: 'Upload temporarily unavailable. Try again or contact support.' }, 503);
  if (!key || !url) return unavailable();

  let body: { token?: unknown; orderId?: unknown; file?: unknown } | null;
  try {
    body = await readJsonBody(request, Math.ceil(maxBytes * 4 / 3) + 1024) as typeof body;
  } catch (error) {
    return reply({ error: 'Choose a PDF, JPG or PNG up to 3 MB.' }, error instanceof RangeError ? 413 : 400);
  }

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  let orderId: string | null = null;
  let ownerId: string | null = null;
  if (typeof body?.token === 'string' && body.token.length < 300) {
    orderId = await verifyGuestTrackingTokenWithAnySecret(body.token, process.env);
  } else if (typeof body?.orderId === 'string' && /^[0-9a-f-]{36}$/i.test(body.orderId)) {
    const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (bearer) {
      const { data } = await admin.auth.getUser(bearer);
      if (data.user) {
        ownerId = data.user.id;
        orderId = body.orderId;
      }
    }
  }
  const invalidOrder = () => reply({ error: 'Open your secure order link or sign in to upload proof.' }, 404);
  if (!orderId) return invalidOrder();

  const query = admin.from('orders').select('status').eq('id', orderId).eq('payment_provider', 'eft_capitec');
  const { data: order, error: orderError } = await (ownerId ? query.eq('user_id', ownerId) : query.is('user_id', null)).maybeSingle();
  if (orderError) return unavailable();
  if (!order) return invalidOrder();
  if (order.status !== 'pending') return reply({ error: 'This order no longer needs payment proof.' }, 409);

  const { data: allowed, error: limitError } = await admin.rpc('bump_community_rate', {
    _ip_hash: `eft-payment-proof:${orderId}`,
    _limit: 5,
    _window_minutes: 60,
  });
  if (limitError || typeof allowed !== 'boolean') return unavailable();
  if (!allowed) return reply({ error: 'Too many attempts. Try again in an hour or contact support.' }, 429);

  let file: string;
  try {
    file = typeof body?.file === 'string' ? atob(body.file) : '';
  } catch {
    file = '';
  }
  const format = formats.find(({ prefix }) => file.startsWith(prefix));
  if (!format || file.length > maxBytes) return reply({ error: 'Choose a PDF, JPG or PNG up to 3 MB.' }, 400);

  const bytes = Uint8Array.from(file, (character) => character.charCodeAt(0));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const { error } = await admin.storage.from('eft-payment-proofs').upload(
    `${orderId}/${hash}.${format.extension}`, bytes, { contentType: format.mime, upsert: false },
  );
  if (error && error.statusCode !== '409') return unavailable();
  if (!error) await alertOrdersTeam(admin, orderId, hash);
  return reply({ received: true });
}

// Proof uploads used to sit unseen until someone checked storage. Best effort: a failed
// alert never blocks the customer's upload.
async function alertOrdersTeam(admin: SupabaseClient, orderId: string, hash: string) {
  try {
    const [{ data: order }, { data: eft }] = await Promise.all([
      admin.from('orders').select('customer_name, total').eq('id', orderId).maybeSingle(),
      admin.from('psa_orders').select('payment_reference, order_total').eq('order_id', orderId).maybeSingle(),
    ]);
    const reference = eft?.payment_reference ? String(eft.payment_reference) : 'unknown reference';
    const amount = Number(eft?.order_total ?? order?.total);
    const amountText = Number.isFinite(amount) ? `R${amount.toFixed(2)}` : 'amount unknown';
    const customerName = typeof order?.customer_name === 'string' ? order.customer_name.trim() : '';
    const customer = customerName || 'Customer';
    await admin.from('email_outbox').insert({
      recipient_email: process.env.ORDERS_ALERT_EMAIL || 'orders@peptide-south-africa.com',
      template: 'internal_payment_proof_received',
      payload: {
        order_id: orderId,
        order_reference: reference,
        subject: `Proof of payment received: ${reference} (${amountText})`,
        text: [
          `${customer} uploaded proof of payment for order ${reference} (${amountText}).`,
          ``,
          `Check the Capitec Business account for a deposit with reference ${reference}, then confirm the order so the customer receives their payment confirmation.`,
          ``,
          `Proof file: eft-payment-proofs/${orderId}/${hash}`,
        ].join('\n'),
      },
      idempotency_key: `payment_proof_alert:${orderId}:${hash}`,
      status: 'queued',
      send_at: new Date().toISOString(),
    });
  } catch (alertError) {
    console.error('payment proof alert failed', alertError instanceof Error ? alertError.message : 'unknown');
  }
}
