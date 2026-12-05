export const COURIER_GUY = 'The Courier Guy';
export const COURIER_GUY_TRACKING_URL = 'https://portal.thecourierguy.co.za/track';

export function normalizeWaybill(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const waybill = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9-]{2,63}$/.test(waybill) ? waybill : null;
}

export function courierGuyWaybill(courier: string | null, trackingNumber: string | null): string | null {
  const name = courier?.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (name && ['thecourierguy', 'courierguy', 'tcg', 'pudo', 'eurolock', 'thecourierguypudo'].includes(name)) {
    return normalizeWaybill(trackingNumber);
  }
  return null;
}
