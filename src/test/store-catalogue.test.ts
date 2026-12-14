import { it, expect } from "vitest";
import handler from "../../api/store-catalogue";
import { packPrice } from "../../supabase/functions/_shared/pricing";
it("publishes current checkout pack prices and BAC single-vial availability", async () => {
  const response = handler(
    new Request("https://example.invalid/api/store-catalogue"),
  );
  const catalogue = await response.json();
  expect(response.headers.get("cache-control")).toContain("no-store");
  const product = catalogue.products.find(
    (p: { slug: string }) => p.slug === "cerebrolysin",
  );
  expect(
    product.packs.find((p: { quantity: number }) => p.quantity === 3).totalZar,
  ).toBe(packPrice("cerebrolysin", 3));
  expect(
    catalogue.products.find(
      (p: { slug: string }) => p.slug === "bac-water-bacteriostatic",
    ).packs,
  ).toHaveLength(1);
});
