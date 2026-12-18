import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import coaScanHandler, { resolveCoaScan } from "../../api/coa-scan";
import { staticCoas } from "@/data/coas";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("release contracts", () => {
  it("keeps checkout, footer, policies and structured data EFT-only", () => {
    const publicPaymentSources = [
      "src/pages/CheckoutPage.tsx",
      "src/pages/TermsPage.tsx",
      "src/pages/RefundPolicyPage.tsx",
      "src/components/CheckoutTrustBar.tsx",
      "src/components/SecurityChecklist.tsx",
      "src/components/PaymentMethodsBanner.tsx",
      "src/components/Footer.tsx",
      "src/lib/seo.ts",
      "index.html",
      "public/_headers",
    ].map(read).join("\n");

    expect(publicPaymentSources).toMatch(/EFT/i);
    expect(publicPaymentSources).not.toMatch(
      /PayFast|NowPayments|Visa|Mastercard|PayPal|Apple Pay|Google Pay|SnapScan|Zapper|Mobicred|Masterpass|PCI-DSS/i,
    );
  });

  it("keeps the active weight-loss journey on approved prices and one CTA destination", () => {
    const active = [
      "src/pages/HomePage.tsx",
      "src/pages/FatLossProtocolPage.tsx",
      "src/pages/AboutPage.tsx",
      "src/pages/ShopPage.tsx",
      "src/pages/ProductPage.tsx",
      "src/pages/QuizFunnelPage.tsx",
      "src/components/HeroShop.tsx",
      "src/components/CategoryShowcase.tsx",
      "src/components/FeaturedProductRail.tsx",
      "src/components/FloatingProductFollower.tsx",
      "src/components/FrequentlyBoughtTogether.tsx",
      "src/components/BookConsultLink.tsx",
      "src/components/ProtocolPlans.tsx",
      "src/components/WeightLossPricing.tsx",
      "src/lib/quizProtocolFallback.ts",
      "supabase/functions/generate-protocol/index.ts",
    ].map(read).join("\n");
    expect(active).not.toMatch(/R1,495|R995|R299/);
    expect(active).not.toMatch(/Book a Consultation|Book a 15-min Consult|Book Zoom Consultation|Start Medical Quiz|Start Your Protocol|Buy Monthly|Buy Now|Get Your Personalised Plan|Start Your Transformation Today/);
    expect(active).not.toContain("/quiz?product=");
    expect(read("src/components/BookConsultLink.tsx")).toContain('"/quiz?intent=consult"');
    const pricing = read("supabase/functions/_shared/pricing.ts");
    expect(pricing).toContain("weight_loss_monthly_1999");
    expect(pricing).toContain("weight_loss_12_week_4999");
  });

  it("keeps the testimonial videos embedded in the research-first hero", () => {
    const hero = read("src/components/HeroShop.tsx");
    const videoRail = read("src/components/SupportVideosSection.tsx");
    const clips = read("src/data/testimonialClips.ts");

    expect(hero).toContain("<SupportVideosSection embeddedInHero />");
    expect(videoRail).toContain("Customer video stories");
    expect(videoRail).toContain("Products are supplied for lawful laboratory research only.");
    expect(clips.match(/id: "/g)).toHaveLength(5);
  });

  it("keeps EFT creation server-priced and retry-idempotent", () => {
    const client = read("src/lib/eftCheckout.ts");
    const server = read("api/eft-create-order.ts");
    const migration = read("supabase/migrations/20260827150000_pricing_analytics_events.sql");
    expect(client).toContain("requestId");
    expect(client).not.toMatch(/body:\s*\{[^}]*\bamount\b/s);
    expect(client).toContain('fetch("/api/eft-create-order"');
    expect(server).toContain("quoteCheckout(body.selections");
    expect(server).toContain("checkout_request_id");
    expect(migration).toContain("orders_checkout_request_id_idx");
    expect(migration).toContain("emit_verified_eft_revenue_events");
    expect(migration).toContain("analytics_events_settlement_once_idx");
  });

  it("re-applies the EFT settlement order_id cast after every production build migration", () => {
    const script = read("scripts/apply-production-migration.mjs");
    const castFix = read("supabase/migrations/20260912213000_fix_eft_settlement_order_id_cast.sql");
    const replayed = script.indexOf("20260827150000_pricing_analytics_events.sql");
    const fixed = script.indexOf("20260912213000_fix_eft_settlement_order_id_cast.sql");
    expect(replayed).toBeGreaterThan(-1);
    expect(fixed).toBeGreaterThan(replayed);
    expect(castFix).toMatch(/where id = new\.order_id::uuid/);
  });

  it("runs the authenticated EFT contract from an isolated declarative baseline", () => {
    const workflow = read(".github/workflows/eft-sandbox.yml");
    const contract = read("scripts/ci/eft-sandbox-contract.mjs");
    const baselineGuard = read("scripts/ci/verify-declarative-baseline.mjs");
    const config = read("supabase/config.toml");
    expect(workflow).toContain("Verify declarative production baseline");
    expect(workflow).toContain("if: github.event_name == 'push' || github.event_name == 'pull_request'");
    expect(workflow).toContain('project_id = "eft-declarative-sandbox-ci"');
    expect(workflow).toContain("Refusing to rewrite an unexpected Supabase project_id");
    expect(workflow).toContain("supabase db schema declarative sync");
    expect(workflow).toContain("--strict-coverage");
    expect(workflow).toContain('mv supabase/migrations "$RUNNER_TEMP/production-migrations"');
    expect(workflow).not.toContain("CI-only no-op for recovered production migration");
    expect(workflow).not.toContain("20260827145959_ci_psa_orders.sql");
    expect(workflow).toContain("supabase start");
    expect(workflow).toContain("supabase functions serve eft-create-order");
    expect(workflow).toContain("supabase stop --no-backup");
    expect(workflow.indexOf("Build a clean migration from the declarative baseline"))
      .toBeLessThan(workflow.indexOf("Start isolated local Supabase"));
    expect(workflow.indexOf("Serve the native EFT functions locally"))
      .toBeLessThan(workflow.indexOf("Run authenticated EFT sandbox contract"));
    expect(workflow).toContain("version: 2.117.0");
    expect(config).toContain("[db.migrations]");
    expect(config).toContain('schema_paths = ["./schemas/**/*.sql"]');
    expect(read("supabase/roles.sql")).toContain("CREATE ROLE crm_reader NOLOGIN");
    expect(config).toMatch(/\[experimental\.pgdelta\]\s+enabled = true/);
    expect(config).toMatch(/\[functions\.eft-create-order\]\s+verify_jwt = true/);
    expect(baselineGuard).toContain('"_cluster/misc.sql"');
    expect(baselineGuard).toContain("operational scheduler state");
    expect(contract).toContain("signInWithPassword");
    expect(contract).toContain("Unauthenticated checkout returned HTTP");
    expect(contract).toContain("example.invalid");
  });

  it("keeps the EFT sandbox contract price-free, manipulation-aware and cleanup-safe", () => {
    const workflow = read(".github/workflows/eft-sandbox.yml");
    const contract = read("scripts/ci/eft-sandbox-contract.mjs");
    expect(contract).toContain("amount: 1");
    expect(contract).toContain("unitPrice: 1");
    expect(contract).toContain("Server amount mismatch: expected 789");
    expect(contract).toContain("ORDER_CONFLICT");
    expect(contract).toContain("INVALID_CART");
    expect(contract).toContain('deleteRows("email_outbox"');
    expect(contract).toContain('deleteRows("psa_orders"');
    expect(contract).toContain('deleteRows("orders"');
    expect(contract).toContain("admin.auth.admin.deleteUser");
    expect(contract).not.toMatch(/console\.(?:log|error)\((?:first|replay|stored|.*\.data|.*\.bank)/);
    expect(workflow).not.toContain("supabase functions deploy");
    const secretReferences = [...workflow.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]);
    expect(new Set(secretReferences)).toEqual(new Set(["VERCEL_TOKEN"]));
    expect(workflow).not.toMatch(/secrets\.(?:SUPABASE|EFT|CHECKOUT)/);
  });

  it("runs a disposable deployed checkout canary on a schedule", () => {
    const workflow = read(".github/workflows/eft-sandbox.yml");
    const contract = read("scripts/ci/eft-sandbox-contract.mjs");
    expect(workflow).toContain('cron: "17 4 * * *"');
    expect(workflow).toContain("cloudflared-linux-amd64");
    expect(workflow).toContain("sha256sum --check --strict");
    expect(workflow).toContain("Deploy disposable Vercel checkout canary");
    expect(workflow).toContain('github.ref == \'refs/heads/main\'');
    expect(workflow).toContain("--project \"$VERCEL_PROJECT_ID\"");
    expect(workflow).toContain("EFT_CANARY_DEPLOYMENT_ID=$canary_id");
    expect(workflow).toContain('remove "$canary_deployment"');
    expect(contract).toContain('"vercel@59.16.0"');
    expect(contract).toContain('"--deployment"');
    expect(contract).toContain("deployed Vercel");
  });

  it("routes scheduled canary failures into one actionable operations incident", () => {
    const workflow = read(".github/workflows/eft-sandbox.yml");
    expect(workflow).toContain("issues: write");
    expect(workflow).toContain("needs.local-contract.result == 'failure'");
    expect(workflow).toContain("github.event_name == 'schedule'");
    expect(workflow).toContain("github.event_name == 'workflow_dispatch'");
    expect(workflow).toContain("Checkout canary failure");
    expect(workflow).toContain("gh issue list");
    expect(workflow).toContain("gh issue comment");
    expect(workflow).toContain("gh issue create");
    expect(workflow).toContain("actions/runs/${{ github.run_id }}");
  });

  it("uses Weight Loss as the customer-facing GLP category name", () => {
    const categorySurfaces = [
      "src/pages/ShopPage.tsx",
      "src/pages/HomePage.tsx",
      "src/components/Header.tsx",
      "src/components/Footer.tsx",
      "src/components/HeroShop.tsx",
      "src/lib/seo.ts",
    ].map(read).join("\n");
    expect(categorySurfaces).toContain("Weight Loss");
    expect(categorySurfaces).not.toContain("Metabolic Research");
    expect(categorySurfaces).toContain("/shop?category=GLP");
  });

  it("runs one authoritative QA workflow per PR commit", () => {
    const workflow = read(".github/workflows/qa.yml");
    expect(workflow).toMatch(/push:\s+branches: \[main\]/);
    expect(workflow).not.toContain("'feat/**'");
    expect(workflow).toContain("pull_request:");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("github.event.pull_request.number || github.ref");
    expect(workflow).toContain("cancel-in-progress: true");
  });

  it("only fires Meta Purchase from confirmed bank settlement, never from order creation", () => {
    const orderCreation = read("api/eft-create-order.ts");
    const analytics = read("src/lib/analytics.ts");
    const relay = read("api/meta-capi.ts");
    const reconcile = read("supabase/functions/eft-reconcile/index.ts");

    // Order creation / EFT-instructions-shown must never claim Purchase.
    expect(orderCreation).not.toMatch(/sendMetaCapiEvent|eventName:\s*['"]Purchase['"]/);
    expect(analytics).not.toMatch(/eft_instructions_shown['"]?\s*:\s*['"]Purchase['"]/);

    // The public relay must allowlist Lead/InitiateCheckout only.
    expect(relay).toContain('new Set(["Lead", "InitiateCheckout"])');

    // The bank-settlement step is the sole place Purchase is emitted from,
    // guarded by the same awaiting_eft -> complete transition that settles
    // the order (so it cannot fire twice or fire on an unsettled order).
    expect(reconcile).toContain("eventName: 'Purchase'");
    expect(reconcile).toContain(".eq('payment_status', 'awaiting_eft')");
  });

  it("publishes both the research-use and supplier-report scope notices", () => {
    const footer = read("src/components/Footer.tsx");
    const terms = read("src/pages/TermsPage.tsx");
    expect(footer).toContain("Research use and regulatory status");
    expect(footer).toContain("for lawful laboratory research only");
    expect(footer).toContain("not intended for human use or to diagnose, treat, cure or prevent disease in people or animals");
    expect(footer).toContain("does not constitute medical or veterinary advice");
    expect(footer).toContain("makes no claim that the products in its research catalogue are registered or approved by the South African Health Products Regulatory Authority (SAHPRA)");
    expect(footer).toContain("A published supplier COA verifies the submitted supplier sample");
    expect(terms).toContain("Website content is general information only and is not medical advice");
    expect(terms).toContain("does not authenticate an individual vial");
  });

  it("keeps Tirzepatide explicitly scoped as a supplier source report", () => {
    const tirzepatide = staticCoas.find((record) => record.productSlug === "tz2-tirz");
    expect(tirzepatide?.sourceNote).toContain("source report");
    expect(tirzepatide?.sourceNote).toContain("not a unique PSA vial or lot");
  });

  it.each([
    ["m01", "83567_HGNB5E53261C"],
    ["r01", "61141_UMR871KAJ2N9"],
    ["z01", "164662_D9DXNXDK1YM4"],
    ["t01", "164644_ILEI5C8YKHME"],
  ])("resolves anonymous QR code %s to its lab report", (code, expectedPath) => {
    const result = resolveCoaScan(code);
    expect(result.found).toBe(true);
    expect(result.destination).toContain(expectedPath);
  });

  it("routes QR scans through telemetry and lazy-loads the label studio", () => {
    const vercelConfig = read("vercel.json");
    const testingPage = read("src/pages/TestingPage.tsx");
    expect(vercelConfig).toContain('"source": "/v/:code"');
    expect(vercelConfig).toContain('"destination": "/api/coa-scan?code=:code"');
    expect(testingPage).toContain('lazy(() => import("@/components/CoaLabelStudio"))');
    expect(testingPage).toContain("<Suspense");
  });

  it("returns real 404 responses instead of rewriting every unknown URL to the SPA", () => {
    const vercelConfig = JSON.parse(read("vercel.json"));
    const custom404 = read("public/404.html");

    expect(vercelConfig.rewrites).not.toContainEqual({
      source: "/(.*)",
      destination: "/index.html",
    });
    expect(vercelConfig.rewrites).toEqual(
      expect.arrayContaining([
        { source: "/cart", destination: "/index.html" },
        { source: "/checkout/:path*", destination: "/index.html" },
        { source: "/order/:id", destination: "/index.html" },
        { source: "/admin/:path*", destination: "/index.html" },
      ]),
    );
    expect(vercelConfig.redirects).toEqual(
      expect.arrayContaining([
        { source: "/5-pack", destination: "/build-your-stack", permanent: true },
        { source: "/pets", destination: "https://pets.peptide-south-africa.com/", permanent: true },
      ]),
    );
    for (const route of ["cart", "checkout", "order", "track-order", "account", "auth", "admin"]) {
      expect(vercelConfig.headers).toContainEqual({
        source: `/${route}/:path*`,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      });
    }
    expect(custom404).toContain('content="noindex, follow"');
    expect(custom404).toContain("Page not found");
  });

  it("uses the www host consistently in public URLs and structured data", () => {
    const publicUrlSources = [
      "src/pages/BuyBpc157SA.tsx",
      "src/pages/BuyGhkCuSA.tsx",
      "src/pages/BuyMotsCSA.tsx",
      "src/pages/BuyRetatrutideSA.tsx",
      "src/pages/BuyTesamorelinSA.tsx",
      "src/pages/BuyTirzepatideSA.tsx",
      "src/pages/CheckoutSuccessPage.tsx",
      "src/components/CoaLabelStudio.tsx",
    ].map(read).join("\n");

    expect(publicUrlSources).not.toContain("https://peptide-south-africa.com");
    expect(publicUrlSources).toContain("https://www.peptide-south-africa.com");
  });

  it("keeps public routes code-split and enforces the production bundle budget", () => {
    const htmlShell = read("index.html");
    const appShell = read("src/AppShell.tsx");
    const clientEntry = read("src/main.tsx");
    const prerender = read("scripts/prerender.mjs");
    const packageJson = read("package.json");
    const bundleBudget = read("scripts/check-bundle-budget.mjs");

    expect(htmlShell).not.toMatch(/<noscript>[\s\S]*?<h1(?:\s|>)/);
    expect(appShell).not.toMatch(/^import .*@\/pages\//m);
    expect(appShell.match(/lazy\(\(\) => import\("@\/pages\//g)?.length).toBeGreaterThanOrEqual(40);
    expect(prerender).toContain("data-prerender-path");
    expect(clientEntry).toContain("normalizePath(prerenderPath) === normalizePath(window.location.pathname)");
    expect(clientEntry).toContain("root.replaceChildren()");
    expect(packageJson).toContain("node scripts/check-bundle-budget.mjs");
    expect(bundleBudget).toContain("300 * 1024");
  });

  it("emits an anonymous event and a no-store redirect for a QR request", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const response = coaScanHandler(
      new Request("https://www.peptide-south-africa.com/api/coa-scan?code=z01"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("Location")).toContain("164662_D9DXNXDK1YM4");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(info).toHaveBeenCalledOnce();
    const event = JSON.parse(String(info.mock.calls[0][0]));
    expect(event).toMatchObject({
      event: "coa_qr_scan",
      anonymous: true,
      code: "z01",
      scope: "supplier_source_report",
    });
    expect(event).not.toHaveProperty("ip");
    expect(event).not.toHaveProperty("userAgent");
    expect(event).not.toHaveProperty("referrer");
    info.mockRestore();
  });
});
