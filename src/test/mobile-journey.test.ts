import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "@/lib/clipboard";
import { getOrCreateEftRequestId, emptyCheckoutForm } from "@/lib/eftCheckout";
import { hasMobilePurchaseBar } from "@/lib/mobilePurchaseBar";

afterEach(() => { vi.unstubAllGlobals(); window.sessionStorage.clear(); });

describe("mobile purchase journey", () => {
  it("keeps floating buttons clear of every mobile purchase bar", () => {
    for (const path of ["/", "/cart", "/product/kpv", "/build-your-stack", "/build-your-stack/", "/quiz"])
      expect(hasMobilePurchaseBar(path)).toBe(true);
    expect(hasMobilePurchaseBar("/shop")).toBe(false);
  });

  it("copies payment details in browsers without the clipboard API", async () => {
    vi.stubGlobal("navigator", {});
    let copied = "";
    document.execCommand = vi.fn(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    expect(await copyText("1785.00")).toBe(true);
    expect(copied).toBe("1785.00");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("creates a valid request id on phones without crypto.randomUUID", () => {
    vi.stubGlobal("crypto", { getRandomValues: (b: Uint8Array) => b.fill(255) });
    expect(getOrCreateEftRequestId([], emptyCheckoutForm))
      .toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
