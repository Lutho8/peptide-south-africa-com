import { createClient } from '@supabase/supabase-js';
import { COURIER_GUY, courierGuyWaybill, normalizeWaybill } from './_shared/courierTracking.js';
import { readJsonBody } from './_shared/readJsonBody.js';

export const config = { runtime: 'edge' };

export default async function handler(request: Request): Promise<Response> {
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!bearer) return reply({ error: 'Sign in as a PSA administrator.' }, 401);

  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const unavailable = () => reply({ error: 'Waybill service is temporarily unavailable.' }, 503);
  if (!url || !secret) return unavailable();
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user } } = await admin.auth.getUser(bearer);
  if (!user) return reply({ error: 'Sign in as a PSA administrator.' }, 401);
  const { data: isAdmin, error: roleError } = await admin.rpc('has_role', { _user_id: user.id, _role: 'admin' });
  if (roleError) return unavailable();
  if (isAdmin !== true) return reply({ error: 'PSA administrator access is required.' }, 403);

  let body: { orderReference?: unknown; waybill?: unknown; deliveredAt?: unknown } | null;
  try {
    body = await readJsonBody(request, 1024) as typeof body;
  } catch (error) {
    return reply({ error: 'Enter the order reference and courier waybill.' }, error instanceof RangeError ? 413 : 400);
  }

  const reference = typeof body?.orderReference === 'string' ? body.orderReference.trim().toUpperCase() : '';
  const waybill = normalizeWaybill(body?.waybill);
  if (!/^PSA-[A-Z0-9]{6}(?:-[A-Z0-9]{8})?$/.test(reference) || !waybill) {
    return reply({ error: 'Enter the full PSA order reference and the waybill number printed on the courier label.' }, 400);
  }

  const byPaymentReference = reference.length === 10;
  const orders = admin.from('orders').select('id,public_ref,status,shipping_method');
  let webOrderId: string | null = null;
  let psaOrderId: number | null = null;
  if (byPaymentReference) {
    const { data: paymentOrder, error } = await admin.from('psa_orders')
      .select('id,unified_order_id').eq('payment_reference', reference).eq('payment_method', 'eft_capitec').maybeSingle();
    if (error) return unavailable();
    if (!paymentOrder?.unified_order_id) return reply({ error: 'No order matches that PSA reference.' }, 404);
    psaOrderId = paymentOrder.id;
    webOrderId = paymentOrder.unified_order_id;
  }

  const { data: order, error: orderError } = await (webOrderId ? orders.eq('id', webOrderId) : orders.eq('public_ref', reference)).maybeSingle();
  if (orderError) return unavailable();
  if (!order) return reply({ error: 'No order matches that PSA reference.' }, 404);
  if (order.status !== 'paid') return reply({ error: 'This order is awaiting payment or is closed.' }, 409);

  const { data: shipment, error: shipmentError } = await admin.from('shipments')
    .select('id,courier,tracking_number,status,updated_at,delivered_at').eq('web_order_id', order.id).maybeSingle();
  if (shipmentError) return unavailable();
  if (body?.deliveredAt !== undefined) {
    const at = typeof body.deliveredAt === 'string' ? Date.parse(body.deliveredAt) : NaN;
    if (!Number.isFinite(at) || at > Date.now() || new Date(at).toISOString() !== body.deliveredAt) {
      return reply({error:'Enter the delivery date and time confirmed by the courier.'},400);
    }
    if (!shipment || courierGuyWaybill(shipment.courier,shipment.tracking_number) !== waybill) {
      return reply({error:'The confirmed waybill must match the saved waybill for this order.'},409);
    }
    if (shipment.delivered_at) {
      if (Date.parse(shipment.delivered_at) !== at) return reply({error:'This shipment already has a different delivery time.'},409);
      return reply({orderReference:reference,waybill,deliveredAt:shipment.delivered_at});
    }
    if (['cancelled','returned'].includes(shipment.status)) return reply({error:'This shipment is closed.'},409);
    const {data,error} = await admin.from('shipments').update({status:'delivered',delivered_at:body.deliveredAt})
      .eq('id',shipment.id).eq('updated_at',shipment.updated_at).is('delivered_at',null).select('id').maybeSingle();
    if (error || !data) return reply({error:'Delivery could not be recorded. Check packing records and the current shipment before retrying.'},409);
    return reply({orderReference:reference,waybill,deliveredAt:body.deliveredAt});
  }
  if (!shipment) {
    if (psaOrderId === null) {
      const {data: paymentOrder, error} = await admin.from('psa_orders').select('id')
        .eq('unified_order_id', order.id).eq('payment_method','eft_capitec').maybeSingle();
      if (error) return unavailable();
      psaOrderId = paymentOrder?.id ?? null;
    }
    const shippingMethods = ['postnet_to_postnet', 'cape_town_local', 'paxi_accessories'];
    const { error } = await admin.from('shipments').insert({
      web_order_id: order.id,
      order_ref: order.public_ref,
      psa_order_id: psaOrderId,
      service: shippingMethods.includes(order.shipping_method) ? order.shipping_method : 'postnet_to_door',
      courier: COURIER_GUY,
      tracking_number: waybill,
    });
    if (error?.code === '23505') return reply({ error: 'The shipment changed while saving. Check the details and try again.' }, 409);
    if (error) return unavailable();
    return reply({ orderReference: reference, waybill });
  }
  if (['cancelled', 'returned'].includes(shipment.status)) return reply({ error: 'This shipment is closed.' }, 409);

  const currentWaybill = courierGuyWaybill(shipment.courier, shipment.tracking_number);
  if (currentWaybill === waybill) return reply({ orderReference: reference, waybill });
  if (shipment.tracking_number && !currentWaybill) {
    return reply({ error: 'This shipment already has a tracking number for another courier. Resolve it in fulfilment first.' }, 409);
  }

  const { data: saved, error: saveError } = await admin.from('shipments')
    .update({ courier: COURIER_GUY, tracking_number: waybill })
    .eq('id', shipment.id).eq('updated_at', shipment.updated_at)
    .select('id').maybeSingle();
  if (saveError) return reply({ error: 'The waybill could not be saved. Check the shipment in fulfilment and try again.' }, 409);
  if (!saved) return reply({ error: 'The shipment changed while saving. Check the details and try again.' }, 409);
  return reply({ orderReference: reference, waybill });
}
