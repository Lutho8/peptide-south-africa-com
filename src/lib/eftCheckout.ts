import { CATALOG_VERSION } from "../../supabase/functions/_shared/catalog-release";
import { supabase } from "@/integrations/supabase/client";
import type { CartItem } from "@/context/CartContext";
import { SHIPPING_RULES, getShippingCost } from "@/lib/shipping";
import { validateCheckout, type CheckoutForm } from "@/lib/checkoutSchema";
import {
  quoteCheckout,
  type CheckoutSelection,
  type MixBundleSize,
} from "../../supabase/functions/_shared/pricing";
import {
  CHECKOUT_POLICY_VERSION,
  REPORT_SCOPE_VERSION,
} from "../../supabase/functions/_shared/checkout-consent";

export const CHECKOUT_FORM_KEY = "rtt_checkout_form";
export const EFT_SESSION_KEY = "rtt_eft_instructions";
export const EFT_REQUEST_KEY = "rtt_eft_request";

export type EftBankDetails = {
  account_name: string;
  bank: string;
  account_number: string;
  branch_code: string;
  reference: string;
};

export type EftInstructionsState = {
  orderId: string;
  amount: number;
  paymentReference: string;
  bank: EftBankDetails;
  trackingUrl?: string | null;
};

export const emptyCheckoutForm: CheckoutForm = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  suburb: "",
  address1: "",
  city: "",
  region: "",
  postalCode: "",
  researchPurchaseAcknowledged: false,
  marketingConsent: false,
  whatsappConsent: false,
  consentPolicyVersion: CHECKOUT_POLICY_VERSION,
};

/** Read the shopper's previously entered checkout details (session-scoped). */
export function loadSavedCheckoutForm(): CheckoutForm | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(CHECKOUT_FORM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CheckoutForm>;
    const versionMatches = parsed.consentPolicyVersion === CHECKOUT_POLICY_VERSION;
    return {
      ...emptyCheckoutForm,
      ...parsed,
      ...(!versionMatches ? {
        researchPurchaseAcknowledged: false,
        marketingConsent: false,
        whatsappConsent: false,
      } : {}),
      consentPolicyVersion: CHECKOUT_POLICY_VERSION,
    };
  } catch {
    return null;
  }
}

/** True when we have everything needed to skip the form entirely. */
export function hasCompleteCheckoutDetails(form: CheckoutForm | null): form is CheckoutForm {
  if (!form) return false;
  return validateCheckout(form).ok === true;
}

export function checkoutTotals(totalPrice: number) {
  const rule = SHIPPING_RULES["South Africa"];
  const ship = getShippingCost(totalPrice, "South Africa") ?? 0;
  return {
    rule,
    ship,
    grandTotal: Math.round((totalPrice + ship) * 100) / 100,
    freeUnlocked: ship === 0,
  };
}

interface StartEftArgs {
  partnerCode?: string;
  reviewCredit?: string;
  items: CartItem[];
  form: CheckoutForm;
}

/** Convert mutable UI cart lines into the price-free selection contract. */
export function toCheckoutSelections(items: CartItem[]): CheckoutSelection[] {
  const selections: CheckoutSelection[] = [];
  const seenBundles = new Set<string>();

  for (const item of items) {
    if (item.bundleId) {
      if (seenBundles.has(item.bundleId)) continue;
      seenBundles.add(item.bundleId);
      const lines = items.filter((candidate) => candidate.bundleId === item.bundleId);
      const size = lines.length as MixBundleSize;
      if (size !== 5) throw new Error("Bundle selection is stale. Please rebuild the pack.");
      if (lines.some((line) => line.quantity !== 1)) {
        throw new Error("Bundle quantity is stale. Please rebuild the pack.");
      }
      selections.push({ kind: "mix_bundle", size, slugs: lines.map((line) => line.product.slug) });
      continue;
    }
    selections.push({
      kind: "item",
      slug: item.product.slug,
      sku: item.product.sku,
      variantLabel: item.variantLabel ?? null,
      quantity: item.quantity,
    });
  }
  return selections;
}

function newRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Older phones and in-app browsers: build the same version 4 UUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export function getOrCreateEftRequestId(selections: CheckoutSelection[], form: CheckoutForm, creditFingerprint = ""): string {
  const fingerprint = JSON.stringify({
    catalogVersion: CATALOG_VERSION,
    selections,
    creditFingerprint,
    customer: {
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim().toLowerCase(),
    },
    delivery: { phone: form.phone.trim(), suburb: form.suburb.trim(), address_line_1: form.address1.trim(), city: form.city.trim(), province: form.region.trim(), postal_code: form.postalCode.trim() },
    consent: {
      policyVersion: CHECKOUT_POLICY_VERSION,
      reportScopeVersion: REPORT_SCOPE_VERSION,
      researchPurchaseAcknowledged: form.researchPurchaseAcknowledged,
      marketingConsent: form.marketingConsent,
      whatsappConsent: form.whatsappConsent,
    },
  });
  try {
    const raw = window.sessionStorage.getItem(EFT_REQUEST_KEY);
    const pending = raw ? JSON.parse(raw) as { requestId?: unknown; fingerprint?: unknown } : null;
    if (
      pending
      && typeof pending.requestId === "string"
      && typeof pending.fingerprint === "string"
      && pending.fingerprint === fingerprint
    ) {
      return pending.requestId;
    }
    const requestId = newRequestId();
    window.sessionStorage.setItem(EFT_REQUEST_KEY, JSON.stringify({ requestId, fingerprint }));
    return requestId;
  } catch {
    return newRequestId();
  }
}

function clearEftRequestId(requestId: string): void {
  try {
    const raw = window.sessionStorage.getItem(EFT_REQUEST_KEY);
    const pending = raw ? JSON.parse(raw) as { requestId?: unknown } : null;
    if (pending?.requestId === requestId) window.sessionStorage.removeItem(EFT_REQUEST_KEY);
  } catch {
    // A checkout response remains valid even when session storage is unavailable.
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 1_200;

/**
 * Retries a dropped connection or gateway-style failure once. Safe because the
 * server treats a repeated requestId as the same order.
 */
async function postOrder(init: RequestInit): Promise<Response> {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch("/api/eft-create-order", { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const response = await attempt();
    if (![502, 503, 504].includes(response.status)) return response;
  } catch (error) {
    // A timeout already cost the customer 30 seconds: let them decide.
    if (error instanceof Error && error.name === "AbortError") throw error;
  }
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  return attempt();
}

/**
 * EFT-only checkout: submits price-free selections to the same-origin server,
 * which creates the authoritative order before invoking the existing EFT
 * settlement boundary for bank details and email. Throws an Error with a
 * customer-safe message on failure.
 */
export async function startEftCheckout({
  items,
  form,
  partnerCode,
  reviewCredit = "",
}: StartEftArgs): Promise<EftInstructionsState> {
  const selections = toCheckoutSelections(items);
  // Local quote is display-only. The server endpoint independently recomputes
  // the same selection and is the sole authority for the order amount.
  quoteCheckout(selections);
  const creditFingerprint = reviewCredit
    ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reviewCredit))), b => b.toString(16).padStart(2, "0")).join("")
    : "";
  const requestId = getOrCreateEftRequestId(selections, form, creditFingerprint);

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  const response = await postOrder({
    method: "POST",
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requestId,
      catalogVersion: CATALOG_VERSION,
      selections,
      firstName: form.firstName,
      lastName: form.lastName,
      email: form.email,
      partnerCode,
      reviewCredit: reviewCredit || null,
      delivery: { phone: form.phone.trim(), suburb: form.suburb.trim(), address_line_1: form.address1.trim(), city: form.city.trim(), province: form.region.trim(), postal_code: form.postalCode.trim() },
      consent: {
        researchPurchaseAcknowledged: form.researchPurchaseAcknowledged,
        marketingConsent: form.marketingConsent,
        whatsappMarketingVersion: "2026-12-19",
        whatsappConsent: form.whatsappConsent,
        policyVersion: CHECKOUT_POLICY_VERSION,
        reportScopeVersion: REPORT_SCOPE_VERSION,
        clientAcceptedAt: new Date().toISOString(),
      },
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.error) throw new Error(data?.error || "EFT order could not be started");
  if (!data.order_id || !data.payment_reference || !data.bank || !Number.isFinite(data.amount)) {
    throw new Error("Invalid EFT response");
  }
  clearEftRequestId(requestId);

  return {
    orderId: data.order_id,
    amount: data.amount,
    paymentReference: data.payment_reference,
    bank: data.bank,
    trackingUrl: data.tracking_url ?? null,
  };
}

export function paymentErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : "Checkout could not be started";
  if (/failed to fetch|networkerror|load failed|network request failed|aborted/i.test(msg)) {
    return "We could not connect to checkout. Check your internet connection and try again.";
  }
  return msg.includes("not configured") || msg.includes("503")
    ? "Payment is temporarily unavailable. Please try again shortly."
    : msg;
}
