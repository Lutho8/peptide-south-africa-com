import { it, expect } from "vitest";
import { paymentErrorMessage } from "@/lib/eftCheckout";
it("gives actionable recovery instructions for mobile network errors", () => {
  for (const message of [
    "Failed to fetch",
    "Load failed",
    "NetworkError when attempting to fetch resource.",
  ]) {
    expect(paymentErrorMessage(new Error(message))).toContain(
      "Check your internet connection",
    );
  }
  expect(
    paymentErrorMessage(new Error("Enter a South African cellphone number.")),
  ).toBe("Enter a South African cellphone number.");
});
