import { afterEach, expect, it, vi } from "vitest";
import handler from "../../api/eft-payment-proof";
import { createGuestTrackingToken } from "../../api/_shared/guestTracking";

const mock = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
    insert: vi.fn().mockResolvedValue({ error: null }),
  };
  return { query, upload: vi.fn(), rpc: vi.fn(), getUser: vi.fn() };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => mock.query,
    storage: { from: () => ({ upload: mock.upload }) },
    rpc: mock.rpc,
    auth: { getUser: mock.getUser },
  }),
}));

const orderId = "12345678-1234-4321-9876-123456789012";
const secret = "local-proof-test-fixture-00000000";
const pdf = btoa("%PDF-1.4 fixture");

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

async function submit(body: object, accessToken?: string) {
  vi.stubEnv("SUPABASE_URL", "https://supabase.example.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", secret);
  return handler(new Request("https://shop.example.invalid/api/eft-payment-proof", {
    method: "POST",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    body: JSON.stringify(body),
  }));
}

it("stores a guest receipt privately with a stable key for retries", async () => {
  mock.query.maybeSingle.mockResolvedValue({ data: { status: "pending" } });
  mock.rpc.mockResolvedValue({ data: true });
  mock.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { statusCode: "409" } });
  const token = await createGuestTrackingToken(orderId, secret);

  expect(await (await submit({ token, file: pdf })).json()).toEqual({ received: true });
  expect(await (await submit({ token, file: pdf })).json()).toEqual({ received: true });
  expect(mock.query.is).toHaveBeenCalledWith("user_id", null);
  expect(mock.query.eq).toHaveBeenCalledWith("payment_provider", "eft_capitec");
  const [[path, bytes, config], [retryPath]] = mock.upload.mock.calls;
  expect(path).toMatch(new RegExp(`^${orderId}/[a-f0-9]{64}\\.pdf$`));
  expect(retryPath).toBe(path);
  expect(new TextDecoder().decode(bytes)).toBe("%PDF-1.4 fixture");
  expect(config).toEqual({ contentType: "application/pdf", upsert: false });
});

it("alerts the orders inbox once when new proof arrives, without exposing internal ids as the reference", async () => {
  mock.query.maybeSingle
    .mockResolvedValueOnce({ data: { status: "pending" } })
    .mockResolvedValueOnce({ data: { customer_name: "Test Customer", total: 1957 } })
    .mockResolvedValueOnce({ data: { payment_reference: "PSA-TEST01", order_total: 1957 } })
    .mockResolvedValueOnce({ data: { status: "pending" } });
  mock.rpc.mockResolvedValue({ data: true });
  mock.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { statusCode: "409" } });
  const token = await createGuestTrackingToken(orderId, secret);

  expect(await (await submit({ token, file: pdf })).json()).toEqual({ received: true });
  expect(await (await submit({ token, file: pdf })).json()).toEqual({ received: true });
  expect(mock.query.insert).toHaveBeenCalledTimes(1);
  const [alert] = mock.query.insert.mock.calls[0];
  expect(alert.recipient_email).toBe("orders@peptide-south-africa.com");
  expect(alert.payload.subject).toBe("Proof of payment received: PSA-TEST01 (R1957.00)");
  expect(alert.payload.text).toContain("Test Customer uploaded proof of payment for order PSA-TEST01");
  expect(alert.idempotency_key).toMatch(new RegExp(`^payment_proof_alert:${orderId}:[a-f0-9]{64}$`));
});

it("keeps the upload successful when the alert cannot be queued", async () => {
  mock.query.maybeSingle.mockResolvedValue({ data: { status: "pending" } });
  mock.query.insert.mockRejectedValueOnce(new Error("outbox unavailable"));
  mock.rpc.mockResolvedValue({ data: true });
  mock.upload.mockResolvedValueOnce({ error: null });
  const token = await createGuestTrackingToken(orderId, secret);
  expect(await (await submit({ token, file: pdf })).json()).toEqual({ received: true });
});

it("rejects an invalid link, an order owned by someone else, a paid order, and unsupported files", async () => {
  expect((await submit({ token: "invalid", file: pdf })).status).toBe(404);
  mock.getUser.mockResolvedValue({ data: { user: { id: "customer-id" } } });
  mock.query.maybeSingle.mockResolvedValueOnce({ data: null });
  expect((await submit({ orderId, file: pdf }, "session-fixture")).status).toBe(404);
  expect(mock.query.eq).toHaveBeenCalledWith("user_id", "customer-id");

  const token = await createGuestTrackingToken(orderId, secret);
  mock.query.maybeSingle.mockResolvedValueOnce({ data: { status: "paid" } });
  expect((await submit({ token, file: pdf })).status).toBe(409);
  mock.query.maybeSingle.mockResolvedValueOnce({ data: { status: "pending" } });
  mock.rpc.mockResolvedValueOnce({ data: true });
  expect((await submit({ token, file: btoa("<html>") })).status).toBe(400);
  expect(mock.upload).not.toHaveBeenCalled();
});
