import { createGuestTrackingToken, trackingSigningSecret } from "./_shared/guestTracking.js";
import { validateDelivery } from "./_shared/delivery.js";
import { resolvePartnerAttribution } from "./_shared/partnerAttribution.js";
import { readJsonBody } from "./_shared/readJsonBody.js";
import { CATALOG_VERSION, validateStorefrontRequest, liveListing, BAC_SLUG } from "../supabase/functions/_shared/catalog-release.ts";
import { createClient } from "@supabase/supabase-js";
import {
  PRICING,
  quoteCheckout,
  variantPrice,
  quoteMixSlugs,
  type CheckoutSelection,
} from "../supabase/functions/_shared/pricing.js";
import {
  CHECKOUT_CONSENT_STATEMENTS,
  isValidCheckoutConsent,
} from "../supabase/functions/_shared/checkout-consent.js";

export const config = { runtime: "edge" };

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...(status === 429 ? { "Retry-After": "3600" } : {}) } });

const requiredEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: unknown;
  try {
    payload = await readJsonBody(request, 32 * 1024);
  } catch (error) {
    return error instanceof RangeError
      ? json({ error: "This cart is too large to submit.", code: "REQUEST_TOO_LARGE" }, 413)
      : json({ error: "Invalid checkout request.", code: "BAD_REQUEST" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "Invalid checkout request.", code: "BAD_REQUEST" }, 400);
  }

  try {
    const authHeader = request.headers.get("authorization");

    const supabaseUrl = requiredEnv("SUPABASE_URL");
    const anonKey = requiredEnv("SUPABASE_ANON_KEY");
    const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    const checkoutStoreSecret = requiredEnv("CHECKOUT_STORE_SECRET");
    let userId: string | null = null;
    if (authHeader) {
      if (!authHeader.startsWith("Bearer ")) return json({error:"Invalid session.",code:"AUTH_REQUIRED"},401);
      const authClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
      const {data, error} = await authClient.auth.getUser(authHeader.slice(7));
      if (error || !data.user) return json({error:"Your session has expired. Please sign in again.",code:"AUTH_REQUIRED"},401);
      userId = data.user.id;
    }

    const body = payload as {
      catalogVersion?: unknown;
      requestId?: unknown;
      selections?: CheckoutSelection[];
      firstName?: unknown;
      lastName?: unknown;
      email?: unknown;
      consent?: unknown;
      partnerCode?: unknown;
      reviewCredit?: unknown;
      delivery?: unknown;
    };
    try { validateStorefrontRequest((body ?? {}) as Record<string, unknown>); } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Invalid offer", code: "CATALOGUE_OR_DISCOUNT_CHANGED" }, 409);
    }
    const credit = body.reviewCredit ?? null;
    if (credit !== null && (typeof credit !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(credit))) {
      return json({error:"Enter the private credit code from your review email."},400);
    }
    const requestId = body?.requestId;
    if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return json({ error: "Invalid checkout request.", code: "BAD_REQUEST" }, 400);
    }
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: "Enter a valid email address.", code: "BAD_REQUEST" }, 400);
    }
    let delivery;
    try { delivery = validateDelivery(body.delivery); }
    catch (error) { return json({error: error instanceof Error ? error.message : 'Check your delivery address.', code: 'INVALID_DELIVERY'}, 400); }
    const consent = body?.consent;
    if (!isValidCheckoutConsent(consent)) {
      return json({
        error: "Please accept the required research-use acknowledgements before placing your order.",
        code: "CONSENT_REQUIRED",
      }, 400);
    }
    let quote;
    try {
      quote = quoteCheckout(body.selections ?? []);
    } catch (error) {
      return json({
        error: error instanceof Error ? error.message : "Invalid cart selection.",
        code: "INVALID_CART",
      }, 400);
    }
    if (body.selections.some((selection) => selection.kind === "item" && selection.slug.startsWith("pets-"))) {
      return json({ error: "Please place Pets orders through the Pets store.", code: "INVALID_CART" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ip = process.env.VERCEL === "1"
      ? (request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip"))?.split(",")[0]?.trim()
      : request.headers.get("x-real-ip")?.trim();
    if (!userId && !ip) return json({error:"Unable to verify checkout. Please retry.",code:"RATE_LIMIT_UNAVAILABLE"},503);
    const identity = userId ? `account:${userId}` : ip;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`checkout:${checkoutStoreSecret}:${identity}`));
    const rateKey = `checkout:${Array.from(new Uint8Array(hash)).map(v=>v.toString(16).padStart(2,"0")).join("")}`;
    const {data:allowed,error:rateError}=await admin.rpc("bump_community_rate",{_ip_hash:rateKey,_limit:20,_window_minutes:60});
    if (rateError || typeof allowed !== "boolean") return json({error:"Checkout temporarily unavailable. Please retry.",code:"RATE_LIMIT_UNAVAILABLE"},503);
    if (!allowed) return json({error:"Too many attempts. Please try again later.",code:"RATE_LIMITED"},429);
    let partnerAttribution;
    try { partnerAttribution = await resolvePartnerAttribution(admin, request, body.partnerCode); }
    catch (error) {
      const invalid = error instanceof Error && error.message === "PARTNER_CODE_INVALID";
      return json({ error: invalid ? "That partner code is not active. Correct it or remove it to continue." : "Partner attribution is temporarily unavailable. Please retry.", code: invalid ? "PARTNER_CODE_INVALID" : "PARTNER_UNAVAILABLE" }, invalid ? 400 : 503);
    }
    const payable = quote.total - (credit ? 30 : 0);
    const orderPayload = {
      review_credit_id: credit,
      user_id: userId,
      customer_name: [body.firstName, body.lastName].filter(v => typeof v === 'string').join(' ').trim().slice(0,160),
      customer_email: email,
      customer_phone: delivery.phone,
      shipping_address: delivery,
      order_items: body.selections.map(selection => selection.kind === 'item'
        ? { kind: 'item', slug: selection.slug, sku: liveListing(selection.slug)?.sku, name: liveListing(selection.slug)?.name ?? selection.slug, variantLabel: selection.variantLabel ?? null, quantity: selection.quantity, unit_price: variantPrice(selection.slug, selection.variantLabel), is_accessory: selection.slug === BAC_SLUG }
        : { kind: 'mix_bundle', size: selection.size, slugs: selection.slugs, name: '5-Pack Pick & Mix', quantity: selection.quantity ?? 1, unit_price: quoteMixSlugs(selection.slugs, selection.size).total, is_accessory: false }),
      checkout_request_id: requestId,
      total: payable,
      discount_code: null,
      status: "pending",
      currency: PRICING.currency,
      payment_provider: "eft_capitec",
      order_description: quote.description,
      shipping_country: PRICING.shipping.country,
      shipping_method: PRICING.shipping.method,
      shipping_cost: quote.shipping,
      shipping_currency: PRICING.currency,
      free_shipping_applied: quote.freeShippingApplied,
    };

    let { data: order, error: orderError } = await admin
      .from("orders")
      .select("id, user_id, customer_email, total, currency, order_description, shipping_address, review_credit_id, status")
      .eq("checkout_request_id", requestId)
      .maybeSingle();

    if (!order && !orderError) {
      const inserted = await admin
        .from("orders")
        .insert(orderPayload)
        .select("id, user_id, customer_email, total, currency, order_description, shipping_address, review_credit_id, status")
        .single();
      order = inserted.data;
      orderError = inserted.error;
      if (orderError?.code === "P0030") return json({error:"This credit is unavailable for this email."},409);
      if (orderError?.code === "23505") {
        const raced = await admin
          .from("orders")
          .select("id, user_id, customer_email, total, currency, order_description, shipping_address, review_credit_id, status")
          .eq("checkout_request_id", requestId)
          .maybeSingle();
        if (credit && !raced.data && !raced.error) return json({error:"This credit is already reserved for another order."},409);
        order = raced.data;
        orderError = raced.error;
      }
    }

    if (orderError || !order) {
      console.error("authoritative order creation failed", orderError?.code);
      return json({ error: "Order could not be created. Please try again." }, 500);
    }

    const requestMatches = order.user_id === userId
      && order.customer_email?.trim().toLowerCase() === email
      && String(order.currency).toUpperCase() === PRICING.currency
      && (order.review_credit_id ?? null) === credit
      && (!credit || ["pending","paid"].includes(order.status))
      && Math.abs(Number(order.total) - payable) <= 0.01
      && String(order.order_description ?? "") === quote.description;
    const addressMatches = Object.entries(delivery).every(([key,value]) => order.shipping_address?.[key] === value);
    if (!requestMatches || !addressMatches) {
      return json({ error: "Checkout request conflicts with an earlier cart.", code: "ORDER_CONFLICT" }, 409);
    }

    const { data: existingConsent, error: consentLookupError } = await admin
      .from("checkout_consents")
      .select("user_id, policy_version, report_scope_version, marketing_consent, whatsapp_consent")
      .eq("order_id", order.id)
      .maybeSingle();
    if (consentLookupError) {
      console.error("checkout consent lookup failed", consentLookupError.code);
      return json({ error: "Your acknowledgements could not be recorded. Please try again." }, 500);
    }
    if (existingConsent) {
      const consentMatches = existingConsent.user_id === userId
        && existingConsent.policy_version === consent.policyVersion
        && existingConsent.report_scope_version === consent.reportScopeVersion
        && existingConsent.marketing_consent === consent.marketingConsent
        && existingConsent.whatsapp_consent === (consent.whatsappConsent === true);
      if (!consentMatches) {
        return json({ error: "Checkout consent conflicts with an earlier request.", code: "ORDER_CONFLICT" }, 409);
      }
    } else {
      const { error: consentInsertError } = await admin.from("checkout_consents").insert({
        order_id: order.id,
        user_id: userId,
        policy_version: consent.policyVersion,
        report_scope_version: consent.reportScopeVersion,
        age_confirmed: consent.researchPurchaseAcknowledged,
        research_use_acknowledged: consent.researchPurchaseAcknowledged,
        non_human_use_acknowledged: consent.researchPurchaseAcknowledged,
        report_scope_acknowledged: consent.researchPurchaseAcknowledged,
        marketing_consent: consent.marketingConsent,
        whatsapp_consent: consent.whatsappConsent === true,
        client_accepted_at: consent.clientAcceptedAt,
        statements: { ...CHECKOUT_CONSENT_STATEMENTS, whatsappMarketingVersion: "whatsappMarketingVersion" in consent && consent.whatsappMarketingVersion === "2026-12-19" ? "2026-12-19" : null },
        source: "storefront_checkout",
      });
      if (consentInsertError) {
        console.error("checkout consent insert failed", consentInsertError.code);
        return json({ error: "Your acknowledgements could not be recorded. Please try again." }, 500);
      }
    }

    // The existing settlement function remains the EFT-bank-details and email
    // boundary. It can trust this price because this server created the order.
    const trackingToken = !userId ? await createGuestTrackingToken(order.id, trackingSigningSecret(process.env)) : null;
    const trackingUrl = trackingToken ? `https://www.peptide-south-africa.com/track-order#${trackingToken}` : null;
    const settlementResponse = await fetch(`${supabaseUrl}/functions/v1/eft-create-order`, {
      method: "POST",
      headers: {
        Authorization: authHeader ?? `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
        "x-checkout-store-secret": checkoutStoreSecret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requestId,
        catalogVersion: CATALOG_VERSION,
        selections: body.selections,
        firstName: typeof body.firstName === "string" ? body.firstName : "",
        lastName: typeof body.lastName === "string" ? body.lastName : "",
        email,
        partnerAttribution,
        guestOrder: !userId,
        trackingUrl,
      }),
    });
    const settlement = await settlementResponse.json().catch(() => null) as Record<string, unknown> | null;
    if (!settlementResponse.ok || !settlement || settlement.error) {
      return json({
        error: typeof settlement?.error === "string" ? settlement.error : "EFT order could not be started.",
        code: settlement?.code ?? "EFT_START_FAILED",
      }, settlementResponse.status >= 400 ? settlementResponse.status : 502);
    }

    // No Meta Purchase signal here: this only confirms EFT instructions were
    // issued, not that money has landed. Purchase fires from
    // supabase/functions/eft-reconcile once a matching bank deposit settles
    // the order.
    return json({ ...settlement, order_id: order.id, amount: payable, tracking_url: trackingUrl });
  } catch (error) {
    console.error("eft-create-order failed", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Checkout is temporarily unavailable. Please try again." }, 500);
  }
}
