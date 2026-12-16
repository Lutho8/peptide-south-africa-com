// Invalid partner code terminates after real guest/database rate checks, before order writes.
const base = process.env.BASE_URL || "https://www.peptide-south-africa.com";
const catalogueResponse = await fetch(base + "/api/store-catalogue", {
  signal: AbortSignal.timeout(20000),
});
if (!catalogueResponse.ok)
  throw Error("Catalogue HTTP " + catalogueResponse.status);
const catalogue = await catalogueResponse.json();
const product = catalogue.products.find((item) =>
  item.packs.some((pack) => pack.quantity === 1),
);
if (!catalogue.version || !product)
  throw Error("Current catalogue unavailable");
const payload = {
  requestId: crypto.randomUUID(),
  catalogVersion: catalogue.version,
  selections: [
    {
      kind: "item",
      slug: product.slug,
      variantLabel: "Single Vial",
      quantity: 1,
    },
  ],
  email: "incident-probe@example.invalid",
  partnerCode: "!",
  delivery: {
    phone: "0830000000",
    suburb: "Test",
    address_line_1: "1 Test Street",
    city: "Cape Town",
    province: "Western Cape",
    postal_code: "8001",
  },
  consent: {
    researchPurchaseAcknowledged: true,
    marketingConsent: false,
    policyVersion: "research-checkout-2026-09-13",
    reportScopeVersion: "batch-report-scope-2026-09-01",
    clientAcceptedAt: new Date().toISOString(),
  },
};
const r = await fetch(base + "/api/eft-create-order", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  signal: AbortSignal.timeout(20000),
  body: JSON.stringify(payload),
});
const body = await r.json();
console.log(JSON.stringify({ status: r.status, ...body }));
if (r.status !== 400 || body.code !== "PARTNER_CODE_INVALID")
  process.exitCode = 1;

if (process.exitCode !== 1)
  console.log("Production guest and database checks passed; no order created.");
