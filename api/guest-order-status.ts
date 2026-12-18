import { createClient } from '@supabase/supabase-js';
import { verifyGuestTrackingTokenWithAnySecret } from './_shared/guestTracking.js';
import { courierGuyWaybill } from './_shared/courierTracking.js';
import { readJsonBody } from './_shared/readJsonBody.js';
export const config = { runtime: 'edge' };
export default async function handler(request: Request): Promise<Response> {
  const response = (body: unknown, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...(status === 429 ? {'Retry-After':'60'} : {})}});
  if (request.method !== 'POST') return response({error:'Method not allowed'},405);
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY, url=process.env.SUPABASE_URL;
  if (!secret || !url) return response({error:'Tracking temporarily unavailable'},503);
  let body: { token?: unknown; orderId?: unknown } | null;
  try {
    body = await readJsonBody(request, 1024) as typeof body;
  } catch (error) {
    return error instanceof RangeError
      ? response({error:'Tracking request too large.'},413)
      : response({error:'This tracking link is invalid or expired.'},404);
  }
  const invalidLink = () => response({error:'This tracking link is invalid or expired.'},404);
  const admin = createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
  let orderId: string | null = null;
  let ownerId: string | null = null;
  if (typeof body?.token === 'string' && body.token.length < 300) {
    orderId = await verifyGuestTrackingTokenWithAnySecret(body.token, process.env);
  } else if (typeof body?.orderId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.orderId)) {
    const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (bearer) {
      const { data } = await admin.auth.getUser(bearer);
      if (data.user) {
        ownerId = data.user.id;
        orderId = body.orderId.toLowerCase();
      }
    }
  }
  if (!orderId) return invalidLink();
  const query = admin.from('orders').select('status,total,currency').eq('id', orderId);
  const {data,error} = await (ownerId ? query.eq('user_id', ownerId) : query.is('user_id', null)).maybeSingle();
  if (error) return response({error:'Tracking temporarily unavailable'},503);
  if (!data) return invalidLink();
  // The existing atomic counter is shared by all edge instances. Count only
  // verified links so invalid traffic cannot create arbitrary counter rows.
  const { data: allowed, error: limitError } = await admin.rpc('bump_community_rate', {
    _ip_hash: `guest-order-status:${orderId}`,
    _limit: 30,
    _window_minutes: 1,
  });
  if (limitError || typeof allowed !== 'boolean') return response({error:'Tracking temporarily unavailable'},503);
  if (!allowed) return response({error:'Please wait a minute before checking again.'},429);
  const payment = {status:data.status,total:data.total,currency:data.currency};
  if (data.status !== 'paid') return response(payment);

  const { data: shipment, error: shipmentError } = await admin.from('shipments')
    .select('courier,tracking_number,status').eq('web_order_id', orderId).maybeSingle();
  if (shipmentError) return response({ ...payment, shipmentUnavailable: true });
  const waybill = shipment && shipment.status !== 'cancelled'
    ? courierGuyWaybill(shipment.courier, shipment.tracking_number)
    : null;
  return response({ ...payment, waybill });
}
