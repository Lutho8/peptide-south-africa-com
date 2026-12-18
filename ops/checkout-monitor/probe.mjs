// Exercises the real catalogue, guest-identity and database rate-limit path.
// The invalid partner code stops the request before any order is written.
const DEFAULT_BASE = "https://www.peptide-south-africa.com";

async function probeOnce(base) {
  const signal = () => AbortSignal.timeout(20_000);
  const page = await fetch(base + "/checkout", { signal: signal() });
  if (!page.ok) throw Error("Checkout page HTTP " + page.status);

  const catalogueResponse = await fetch(base + "/api/store-catalogue", { signal: signal() });
  if (!catalogueResponse.ok) throw Error("Catalogue HTTP " + catalogueResponse.status);
  const catalogue = await catalogueResponse.json();
  const product = catalogue.products?.find((item) => item.packs.some((pack) => pack.quantity === 1));
  if (!catalogue.version || !product) throw Error("Current catalogue unavailable");

  const response = await fetch(base + "/api/eft-create-order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: signal(),
    body: JSON.stringify({
      requestId: crypto.randomUUID(),
      catalogVersion: catalogue.version,
      selections: [{ kind: "item", slug: product.slug, variantLabel: "Single Vial", quantity: 1 }],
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
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status !== 400 || body.code !== "PARTNER_CODE_INVALID")
    throw Error(`Order API HTTP ${response.status} ${body.code ?? ""} ${body.error ?? ""}`.trim());

  // The step above stops before the order service. This checks that the
  // storefront can still authenticate to it, again without creating an order.
  const health = await fetch(base + "/api/checkout-health", { signal: signal() });
  const healthBody = await health.json().catch(() => ({}));
  if (!health.ok || healthBody.ok !== true)
    throw Error(`EFT order service check HTTP ${health.status} ${healthBody.stage ?? ""} ${healthBody.code ?? ""}`.trim());
}

/** Returns null when checkout is healthy, otherwise the reason it is not. */
export async function probeCheckout({ base = DEFAULT_BASE, attempts = 1, delayMs = 30_000 } = {}) {
  let reason = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      await probeOnce(base);
      return null;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
      console.error(`Attempt ${attempt}: ${reason}`);
    }
  }
  return reason;
}
