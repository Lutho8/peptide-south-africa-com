import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../../api/checkout-health";

describe("checkout health check", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
    vi.stubEnv("CHECKOUT_STORE_SECRET", "store-secret");
    // jsdom lacks AbortSignal.timeout; the Vercel Edge runtime has it.
    if (typeof AbortSignal.timeout !== "function") {
      Object.defineProperty(AbortSignal, "timeout", { configurable: true, value: () => new AbortController().signal });
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const reply = (status: number, body: unknown) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it("passes only when the order service accepts the storefront and rejects the probe request", async () => {
    reply(400, { code: "BAD_REQUEST" });
    const response = await handler();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const [, init] = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(JSON.parse(String(init.body))).toEqual({ guestOrder: true, requestId: "checkout-health-probe" });
  });

  it("fails when the order service refuses the storefront's credentials", async () => {
    reply(401, { code: "AUTH_REQUIRED" });
    const response = await handler();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, stage: "eft_settlement", code: "AUTH_REQUIRED" });
  });

  it("never returns credentials", async () => {
    reply(403, { code: "TRUSTED_ORIGIN_REQUIRED" });
    const text = await (await handler()).text();
    expect(text).not.toContain("service-key");
    expect(text).not.toContain("store-secret");
  });
});

it("accepts the storefront's service key in either Supabase key format", () => {
  const source = fs.readFileSync("supabase/functions/eft-create-order/index.ts", "utf8");
  expect(source).not.toContain("authHeader !== `Bearer ${serviceRoleKey}`");
  expect(source).toContain("isTrustedStorefrontServer(authHeader, serviceRoleKey)");
  expect(source).toMatch(/claims\?\.role === 'service_role' && claims\?\.iss === 'supabase' && claims\?\.ref === projectRef/);
});
