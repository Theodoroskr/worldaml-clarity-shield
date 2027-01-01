import { describe, it, expect } from "vitest";
import { unfinishedCheckoutOutcome } from "../../supabase/functions/stripe-academy-webhook/checkoutOutcome";

describe("Academy checkouts that end without payment", () => {
  it("records a checkout left without any payment attempt as abandoned, not failed", () => {
    expect(unfinishedCheckoutOutcome("checkout.session.expired", null)).toEqual({
      paymentAttempted: false,
      status: "expired",
    });
  });

  it("records an expired checkout with a declined payment attempt as failed", () => {
    expect(unfinishedCheckoutOutcome("checkout.session.expired", "pi_123")).toEqual({
      paymentAttempted: true,
      status: "failed",
    });
  });

  it("records a failed delayed payment as failed", () => {
    expect(unfinishedCheckoutOutcome("checkout.session.async_payment_failed", null).status).toBe("failed");
  });
});
