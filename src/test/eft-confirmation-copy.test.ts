import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const reconcile = readFileSync("supabase/functions/eft-reconcile/index.ts", "utf8");

function confirmationText(input: Record<string, unknown>): string {
  const start = reconcile.indexOf("function orderConfirmationText(");
  const end = reconcile.indexOf("function json(");
  const body = reconcile.slice(start, end)
    .replace(/\(input: \{[\s\S]*?\}\): string \{/, "(input) {")
    .replace(/: string\[\]/g, "")
    .replace(/ as Record<string, unknown>/g, "");
  return new Function(`${body}; return orderConfirmationText;`)()(input);
}

it("shows customers their PSA payment reference, never the internal order id", () => {
  expect(reconcile).toContain("order_reference: orderReference");
  expect(reconcile).not.toContain("order_reference: order.order_id");
  const text = confirmationText({
    customerName: "Test Customer",
    orderReference: "PSA-TEST01",
    total: 1957,
    items: "BPC-157 5 mg (1 vial; SKU-1) x1, KPV 5 mg (3 vials; SKU-2) x1",
    pets: false,
  });
  expect(text).toContain("Your order PSA-TEST01 is confirmed.");
  expect(text).toContain("- BPC-157 5 mg (1 vial; SKU-1) x1\n- KPV 5 mg (3 vials; SKU-2) x1");
  expect(text).toContain("Total paid: R1,957.00");
  expect(text).toContain("secure, protective packaging");
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
});

it("never promises cold-chain or insulated dispatch in customer-facing copy", () => {
  for (const file of [
    "supabase/functions/eft-create-order/index.ts",
    "supabase/functions/eft-reconcile/index.ts",
    "src/pages/CheckoutSuccessPage.tsx",
    "src/components/TrustComplianceSection.tsx",
  ]) {
    expect(readFileSync(file, "utf8"), file).not.toMatch(/cold.?chain|insulated|gel packs?|ice packs?/i);
  }
});

it("adds the exact vial guide link to PSA order confirmations", () => {
  expect(reconcile).toContain("import { appendVialGuideSection } from '../_shared/post-order.ts';");
  expect(reconcile).toContain(".select('customer_name, order_items')");
  expect(reconcile).toContain("appendVialGuideSection(baseConfirmationText, storeOrder?.order_items)");
  expect(reconcile).toContain("text: confirmationText,");
});
