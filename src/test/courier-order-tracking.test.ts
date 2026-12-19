import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import saveWaybill from "../../api/admin-order-waybill";
import trackOrder from "../../api/guest-order-status";
import { createGuestTrackingToken } from "../../api/_shared/guestTracking";

const orderId = "d8305ea6-e4b5-4433-9517-f875036e2db3";
const userId = "d8305ea6-e4b5-4433-9517-f875036e2db4";
const secret = "local-sandbox-service-secret-only-12345";
const order = { id: orderId, status: "paid", total: 689, currency: "ZAR", public_ref: "PSA-261205-12345678" };
const shipment = { id: "shipment", courier: "PUDO", tracking_number: "ABC123", status: "dispatched", updated_at: "2026-12-05T18:00:00Z", packing_notes: "staff only" };

function request(body: object, bearer?: string) {
  return new Request("https://store.example/api/order", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(bearer && { Authorization: `Bearer ${bearer}` }) },
    body: JSON.stringify(body),
  });
}

function backend({
  isAdmin = false, owner = false, paymentStatus = "paid", courier = "PUDO",
}: { isAdmin?: boolean; owner?: boolean; paymentStatus?: string; courier?: string } = {}) {
  const calls: { url: URL; method: string; body?: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = options?.method ?? "GET";
    calls.push({ url, method, body: String(options?.body ?? "") });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: userId });
    if (url.pathname === "/rest/v1/rpc/has_role") return Response.json(isAdmin);
    if (url.pathname === "/rest/v1/rpc/bump_community_rate") return Response.json(true);
    if (url.pathname === "/rest/v1/psa_orders") {
      expect(url.searchParams.get("payment_reference")).toBe("eq.PSA-ABC123");
      return Response.json({ id: 123, unified_order_id: orderId });
    }
    if (url.pathname === "/rest/v1/orders") {
      if (url.searchParams.has("user_id")) {
        const filter = owner ? `eq.${userId}` : "is.null";
        return Response.json(url.searchParams.get("user_id") === filter ? [{ ...order, status: paymentStatus }] : []);
      }
      expect(url.searchParams.get("id")).toBe(`eq.${orderId}`);
      return Response.json([{ ...order, status: paymentStatus }]);
    }
    if (url.pathname === "/rest/v1/shipments") {
      if (method === "PATCH") return Response.json([{ id: shipment.id }]);
      expect(url.searchParams.get("web_order_id")).toBe(`eq.${orderId}`);
      return Response.json([{ ...shipment, courier }]);
    }
    throw new Error(`Unexpected URL ${url.pathname}`);
  }));
  return calls;
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://db.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", secret);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("courier waybill tracking", () => {
  it("returns only the waybill and payment details for a valid guest link", async () => {
    backend();
    const response = await trackOrder(request({ token: await createGuestTrackingToken(orderId, secret) }));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "paid", total: 689, currency: "ZAR", waybill: "ABC123" });
  });

  it("allows the signed-in owner and denies a different customer's account", async () => {
    backend({ owner: true });
    const owned = await trackOrder(request({ orderId }, "session-token"));
    expect(await owned.json()).toMatchObject({ waybill: "ABC123" });

    const calls = backend();
    expect((await trackOrder(request({ orderId }, "session-token"))).status).toBe(404);
    expect(calls.some(({ url }) => url.pathname.endsWith("shipments"))).toBe(false);
  });

  it("does not surface shipments before payment or label another carrier as The Courier Guy", async () => {
    const calls = backend({ paymentStatus: "pending" });
    const body = { token: await createGuestTrackingToken(orderId, secret) };
    const pending = await trackOrder(request(body));
    expect(await pending.json()).toEqual({ status: "pending", total: 689, currency: "ZAR" });
    expect(calls.some(({ url }) => url.pathname.endsWith("shipments"))).toBe(false);

    backend({ courier: "PostNet" });
    const paid = await trackOrder(request(body));
    expect(await paid.json()).toMatchObject({ waybill: null });
  });

  it("requires a saved, matching courier waybill and records the confirmed timestamp", async () => {
    const calls = backend({isAdmin:true});
    const body = {orderReference:"PSA-ABC123",waybill:"ABC123",deliveredAt:"2026-12-06T10:15:00.000Z"};
    expect((await saveWaybill(request({...body,waybill:"WRONG"},"session-token"))).status).toBe(409);
    expect((await saveWaybill(request(body,"session-token"))).status).toBe(200);
    expect(calls.filter(c=>c.method==="PATCH").map(c=>JSON.parse(c.body!))).toEqual([{status:"delivered",delivered_at:body.deliveredAt}]);
  });

  it("requires admin access to save and resolves an EFT reference to its storefront order", async () => {
    const body = { orderReference: "PSA-ABC123", waybill: "NEW456" };
    const deniedCalls = backend();
    expect((await saveWaybill(request(body, "session-token"))).status).toBe(403);
    expect(deniedCalls.some(({ method }) => method === "PATCH")).toBe(false);

    const calls = backend({ isAdmin: true });
    const response = await saveWaybill(request(body, "session-token"));
    expect(await response.json()).toEqual(body);
    const write = calls.find(({ method }) => method === "PATCH");
    expect(JSON.parse(write?.body ?? "{}")).toEqual({ courier: "The Courier Guy", tracking_number: "NEW456" });
    expect(write?.url.searchParams.get("updated_at")).toBe(`eq.${shipment.updated_at}`);
  });
});
