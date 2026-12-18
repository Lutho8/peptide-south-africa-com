import { describe, expect, it } from "vitest";
import {
  CHECKOUT_CONSENT_STATEMENTS,
  CHECKOUT_POLICY_VERSION,
  isValidCheckoutConsent,
  REPORT_SCOPE_VERSION,
} from "../../supabase/functions/_shared/checkout-consent";
import { type CheckoutForm, validateCheckout } from "@/lib/checkoutSchema";
import { getOrCreateEftRequestId } from "@/lib/eftCheckout";
import fs from "node:fs";
import path from "node:path";

const completeForm: CheckoutForm = {
  firstName: "Research",
  lastName: "Customer",
  email: "researcher@example.com",
  address1: "1 Laboratory Road",
  city: "Cape Town",
  region: "Western Cape",
  phone: "0821234567",
  suburb: "Woodstock",
  postalCode: "8001",
  researchPurchaseAcknowledged: true,
  marketingConsent: false,
  whatsappConsent: false,
  consentPolicyVersion: CHECKOUT_POLICY_VERSION,
};

describe("research checkout consent", () => {
  it("requires the consolidated research purchase acknowledgement", () => {
    const result = validateCheckout({ ...completeForm, researchPurchaseAcknowledged: false });
    expect(result.ok).toBe(false);
    if (result.ok === false) expect(result.errors.researchPurchaseAcknowledged).toBe("err_consent_required");
  });

  it("keeps marketing consent optional and records versioned policy identifiers", () => {
    expect(validateCheckout(completeForm).ok).toBe(true);
    expect(validateCheckout({ ...completeForm, marketingConsent: true }).ok).toBe(true);
    expect(CHECKOUT_POLICY_VERSION).toMatch(/^research-checkout-\d{4}-\d{2}-\d{2}$/);
    expect(REPORT_SCOPE_VERSION).toMatch(/^batch-report-scope-\d{4}-\d{2}-\d{2}$/);
  });

  it("rejects an obsolete checkout policy version", () => {
    const result = validateCheckout({
      ...completeForm,
      consentPolicyVersion: "research-checkout-2026-01-01",
    });
    expect(result.ok).toBe(false);
    if (result.ok === false) expect(result.errors.consentPolicyVersion).toBeDefined();
  });

  it("enforces and records the same consent contract at the server boundary", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "api/eft-create-order.ts"), "utf8");
    expect(source).toContain("isValidCheckoutConsent(consent)");
    expect(source).toContain('.from("checkout_consents").insert');
    expect(source.indexOf("isValidCheckoutConsent(consent)"))
      .toBeLessThan(source.indexOf('.from("orders")'));
    expect(source).toContain('payment_provider: "eft_capitec"');
    expect(source).toContain("existingConsent.marketing_consent === consent.marketingConsent");
    expect(source).toContain("age_confirmed: consent.researchPurchaseAcknowledged");
    expect(source).toContain("research_use_acknowledged: consent.researchPurchaseAcknowledged");
    expect(source).toContain("requestId,");
    expect(source).toContain("selections: body.selections");
    expect(source).toContain("apikey: serviceRoleKey");
    expect(source).toContain('"x-checkout-store-secret": checkoutStoreSecret');
    const edgeSource = fs.readFileSync(path.resolve(process.cwd(), "supabase/functions/eft-create-order/index.ts"), "utf8");
    expect(edgeSource).toContain("CHECKOUT_NOT_CONFIGURED");
    expect(edgeSource).toContain("authHeader?.startsWith('Bearer ')");
    expect(edgeSource).toContain("TRUSTED_ORIGIN_REQUIRED");
    expect(edgeSource).toContain("req.headers.get('x-checkout-store-secret') !== checkoutStoreSecret");
    expect(edgeSource).not.toContain("req.headers.get('apikey') !== serviceRoleKey");
  });

  it("uses a new request when delivery changes", () => {
    const selections = [{ kind: "item" as const, slug: "selank", variantLabel: "3-Pack", quantity: 1 }];
    const initial = getOrCreateEftRequestId(selections, completeForm);
    expect(getOrCreateEftRequestId(selections, {...completeForm, address1: "2 Laboratory Road"})).not.toBe(initial);
  });

  it("uses a new idempotency key when the optional marketing choice changes", () => {
    const selections = [{ kind: "item" as const, slug: "bpc-157", variantLabel: null, quantity: 1 }];
    const initial = getOrCreateEftRequestId(selections, completeForm);
    const changed = getOrCreateEftRequestId(selections, { ...completeForm, marketingConsent: true });
    expect(changed).not.toBe(initial);
  });
  it("keeps WhatsApp opt-in optional, separate and recorded with the consent receipt", () => {
    expect(validateCheckout({ ...completeForm, whatsappConsent: true }).ok).toBe(true);
    expect(CHECKOUT_CONSENT_STATEMENTS.whatsapp).toMatch(/WhatsApp.*reply STOP/);
    const base = { researchPurchaseAcknowledged: true, marketingConsent: false, policyVersion: CHECKOUT_POLICY_VERSION, reportScopeVersion: REPORT_SCOPE_VERSION, clientAcceptedAt: new Date().toISOString() };
    expect(isValidCheckoutConsent(base)).toBe(true);
    expect(isValidCheckoutConsent({ ...base, whatsappConsent: true })).toBe(true);
    expect(isValidCheckoutConsent({ ...base, whatsappConsent: "yes" })).toBe(false);
    const api = fs.readFileSync(path.resolve("api/eft-create-order.ts"), "utf8");
    expect(api).toContain("whatsapp_consent: consent.whatsappConsent === true");
    const page = fs.readFileSync(path.resolve("src/pages/CheckoutPage.tsx"), "utf8");
    expect(page).toContain("CHECKOUT_CONSENT_STATEMENTS.whatsapp");
  });

  it("uses a new idempotency key when the WhatsApp choice changes", () => {
    const selections = [{ kind: "item" as const, slug: "bpc-157", variantLabel: null, quantity: 1 }];
    const initial = getOrCreateEftRequestId(selections, completeForm);
    const changed = getOrCreateEftRequestId(selections, { ...completeForm, whatsappConsent: true });
    expect(changed).not.toBe(initial);
  });
});

describe("single research access tick", () => {
  it("asks for exactly one checkbox at checkout and links the full policy", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("src/pages/CheckoutPage.tsx", "utf8");
    expect(page.match(/type="checkbox"/g)).toHaveLength(1);
    expect(page).toContain('to="/research-access-policy"');
    const policy = readFileSync("src/pages/ResearchAccessPolicyPage.tsx", "utf8");
    for (const key of ["age", "researchUse", "nonHumanUse", "reportScope"]) {
      expect(policy).toContain(`CHECKOUT_CONSENT_STATEMENTS.${key}`);
    }
  });
});
