import { describe, expect, it } from "vitest";
import { salesSummary, type Sale } from "../../api/_shared/salesSummary";
import handler from "../../api/admin-sales";
const sale: Sale = {
  id: "a",
  public_ref: "PSA-A",
  paid_at: "2026-11-30T22:05:00Z",
  customer_email: " test@EXAMPLE.com ",
  customer_name: "Buyer",
  user_id: null,
  total: 150,
};
describe("sales dashboard", () => {
  it("uses SAST dates, matched reversals and booked period expenses", () => {
    const older = {
      ...sale,
      id: "b",
      public_ref: "PSA-B",
      paid_at: "2026-11-30T21:00:00Z",
      customer_email: "test@example.com",
      total: 200,
    };
    const r = salesSummary(
      [older, sale],
      [
        { date: "2026-12-01", category: "ads", amount: 10 },
        { date: "2026-12-01", category: "cogs", amount: 50 },
        { date: "2026-11-30", category: "ads", amount: 99 },
      ],
      [{ order_ref: "PSA-A", amount: 30 }],
      "2026-12-01",
    );
    expect(r).toMatchObject({
      count: 1,
      gross: 150,
      returned: 30,
      net: 120,
      aov: 120,
      cogs: 50,
      marketing: 10,
      knownContribution: 60,
      customers: 1,
      clv: 320,
    });
    expect(r.top[0]).toMatchObject({ orders: 2, net: 320 });
  });
  it("retains anonymous revenue and leaves unknown costs and CLV blank", () => {
    const r = salesSummary([{ ...sale, customer_email: null }], [], [], "");
    expect(r).toMatchObject({
      gross: 150,
      unidentified: 1,
      clv: null,
      top: [],
      marketing: null,
      cogs: null,
      knownContribution: null,
    });
  });
  it("rejects unsigned requests before querying any sales", async () => {
    const res = await handler(
      new Request("https://example.invalid/api/admin-sales"),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});
