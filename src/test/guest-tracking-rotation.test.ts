import { describe, expect, it } from "vitest";
import { createGuestTrackingToken, trackingSigningSecret, verifyGuestTrackingTokenWithAnySecret } from "../../api/_shared/guestTracking";

const orderId = "fdaa7f5a-e97e-4313-89ce-e40377e8010e";
const legacyKey = "legacy-service-role-jwt-".padEnd(64, "x");
const newKey = "sb_secret_".padEnd(41, "y");
const trackingSecret = "dedicated-tracking-secret-".padEnd(64, "z");

describe("guest tracking links across the Supabase key upgrade", () => {
  it("keeps links signed with the old service key working after the switch", async () => {
    const oldLink = await createGuestTrackingToken(orderId, legacyKey);
    const afterSwitch = { SUPABASE_SERVICE_ROLE_KEY: newKey, GUEST_TRACKING_SECRET: trackingSecret, LEGACY_GUEST_TRACKING_SECRET: legacyKey };
    expect(await verifyGuestTrackingTokenWithAnySecret(oldLink, afterSwitch)).toBe(orderId);
  });

  it("signs new links with the dedicated secret and verifies them", async () => {
    const env = { SUPABASE_SERVICE_ROLE_KEY: newKey, GUEST_TRACKING_SECRET: trackingSecret };
    expect(trackingSigningSecret(env)).toBe(trackingSecret);
    const link = await createGuestTrackingToken(orderId, trackingSigningSecret(env));
    expect(await verifyGuestTrackingTokenWithAnySecret(link, env)).toBe(orderId);
  });

  it("works unchanged before the new settings exist", async () => {
    const env = { SUPABASE_SERVICE_ROLE_KEY: legacyKey };
    const link = await createGuestTrackingToken(orderId, trackingSigningSecret(env));
    expect(await verifyGuestTrackingTokenWithAnySecret(link, env)).toBe(orderId);
  });

  it("rejects links signed with any other secret", async () => {
    const forged = await createGuestTrackingToken(orderId, "attacker-secret-".padEnd(64, "a"));
    expect(await verifyGuestTrackingTokenWithAnySecret(forged, { SUPABASE_SERVICE_ROLE_KEY: newKey, GUEST_TRACKING_SECRET: trackingSecret, LEGACY_GUEST_TRACKING_SECRET: legacyKey })).toBeNull();
  });
});
