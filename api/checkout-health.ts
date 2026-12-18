// Production check for the step that creates EFT instructions. It sends the
// exact credentials a real guest order uses, with an invalid request ID, so the
// order service authenticates the storefront and then refuses the request
// before writing anything. No order is created and no secret is returned.
//
// It also checks real orders: any order from the last six hours that is more
// than five minutes old but never received EFT instructions (no psa_orders
// row) fails the check, whatever the cause. Only a count is returned.
import { createClient } from "@supabase/supabase-js";

export const config = { runtime: "edge" };

async function ordersMissingInstructions(supabaseUrl: string, serviceRoleKey: string): Promise<number> {
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const now = Date.now();
  const { data: orders, error } = await admin
    .from("orders")
    .select("id")
    .gte("created_at", new Date(now - 6 * 60 * 60_000).toISOString())
    .lte("created_at", new Date(now - 5 * 60_000).toISOString());
  if (error) throw error;
  if (!orders?.length) return 0;
  const ids = orders.map((order) => String(order.id));
  const { data: issued, error: issuedError } = await admin.from("psa_orders").select("order_id").in("order_id", ids);
  if (issuedError) throw issuedError;
  const done = new Set((issued ?? []).map((row) => String(row.order_id)));
  return ids.filter((id) => !done.has(id)).length;
}

const json = (body: Record<string, unknown>, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export default async function handler(): Promise<Response> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const checkoutStoreSecret = process.env.CHECKOUT_STORE_SECRET;
  if (!supabaseUrl || !serviceRoleKey || !checkoutStoreSecret) return json({ ok: false, stage: "storefront_config" }, 503);
  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/eft-create-order`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
        "x-checkout-store-secret": checkoutStoreSecret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ guestOrder: true, requestId: "checkout-health-probe" }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => ({}))) as { code?: unknown };
    // BAD_REQUEST proves the guest credentials, store secret and EFT settings were all accepted.
    if (response.status !== 400 || body.code !== "BAD_REQUEST")
      return json({ ok: false, stage: "eft_settlement", status: response.status, code: typeof body.code === "string" ? body.code : null }, 503);
  } catch {
    return json({ ok: false, stage: "eft_settlement_unreachable" }, 503);
  }
  try {
    const missing = await ordersMissingInstructions(supabaseUrl, serviceRoleKey);
    if (missing > 0) return json({ ok: false, stage: "real_orders_without_eft_instructions", count: missing }, 503);
  } catch {
    return json({ ok: false, stage: "order_records_unreadable" }, 503);
  }
  return json({ ok: true }, 200);
}
