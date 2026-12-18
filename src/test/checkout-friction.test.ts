import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeMobile } from "../../api/_shared/mobile";
import { saSchema, validateCheckout, type CheckoutForm } from "@/lib/checkoutSchema";
import { CHECKOUT_POLICY_VERSION } from "../../supabase/functions/_shared/checkout-consent";
import { startEftCheckout } from "@/lib/eftCheckout";
import type { CartItem } from "@/context/CartContext";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const item = { product: { slug: "ghk-cu-50mg" }, variantLabel: "Single Vial", quantity: 1 } as unknown as CartItem;

const form: CheckoutForm = {
  firstName: "Siobhán", lastName: "O’Brien", email: "a@example.com", phone: "27 82 123 4567",
  suburb: "Woodstock", address1: "1 Test Street", city: "Cape Town", region: "Western Cape",
  postalCode: "8001", researchPurchaseAcknowledged: true, marketingConsent: false, whatsappConsent: false,
  consentPolicyVersion: CHECKOUT_POLICY_VERSION,
};
const success = { order_id: "o", amount: 1, payment_reference: "PSA-1", bank: {} };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("checkout accepts what real phones type", () => {
  it.each(["0821234567", "082 123 4567", "082.123.4567", "+27821234567", "27821234567",
    "0027821234567", "+27 (0)82 123 4567", "‪+27 82 123‑4567‬"])(
    "normalises %s", (value) => expect(normalizeMobile(value)).toBe("+27821234567"));
  it.each(["", "0211234567", "082123456", "08212345678", "+44 7700 900123", "call me"])(
    "rejects %s", (value) => expect(normalizeMobile(value)).toBeNull());
  it("accepts the curly apostrophe iPhones insert in names", () => {
    expect(validateCheckout(form).ok).toBe(true);
    expect(saSchema.safeParse({ ...form, lastName: "1234" }).success).toBe(false);
  });
});

describe("checkout retries a transient failure once", () => {
  const run = async (fetchMock: ReturnType<typeof vi.fn>) => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    const result = startEftCheckout({ items: [item], form }).then((v) => v, (e: Error) => e);
    await vi.runAllTimersAsync();
    return result;
  };
  const ids = (m: ReturnType<typeof vi.fn>) => m.mock.calls.map(([, init]) => JSON.parse(init.body).requestId);

  it.each([
    ["503", () => Promise.resolve(reply(503, { error: "busy" }))],
    ["dropped connection", () => Promise.reject(new TypeError("Load failed"))],
  ])("recovers from a %s with the same request id", async (_, fail) => {
    const m = vi.fn().mockImplementationOnce(fail).mockResolvedValueOnce(reply(200, success));
    expect(await run(m)).toMatchObject({ orderId: "o" });
    expect(new Set(ids(m)).size).toBe(1);
    expect(m).toHaveBeenCalledTimes(2);
  });
  it("does not repeat a request the customer must correct", async () => {
    const m = vi.fn().mockResolvedValue(reply(400, { error: "Check it" }));
    expect(await run(m)).toMatchObject({ message: "Check it" });
    expect(m).toHaveBeenCalledTimes(1);
  });
});
