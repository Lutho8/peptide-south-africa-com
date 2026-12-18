// Production check for the step that creates EFT instructions. It sends the
// exact credentials a real guest order uses, with an invalid request ID, so the
// order service authenticates the storefront and then refuses the request
// before writing anything. No order is created and no secret is returned.
export const config = { runtime: "edge" };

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
    if (response.status === 400 && body.code === "BAD_REQUEST") return json({ ok: true }, 200);
    return json({ ok: false, stage: "eft_settlement", status: response.status, code: typeof body.code === "string" ? body.code : null }, 503);
  } catch {
    return json({ ok: false, stage: "eft_settlement_unreachable" }, 503);
  }
}
