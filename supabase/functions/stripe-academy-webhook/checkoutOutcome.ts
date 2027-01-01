// Decides how an Academy checkout that ended without payment is recorded.
// "failed"  = a payment was actually attempted and did not go through.
// "expired" = the visitor left the checkout without trying to pay (abandoned).
export type UnfinishedCheckoutStatus = "failed" | "expired";

export function unfinishedCheckoutOutcome(
  eventType: string,
  paymentIntentId: string | null | undefined,
): { paymentAttempted: boolean; status: UnfinishedCheckoutStatus } {
  const paymentAttempted =
    eventType === "checkout.session.async_payment_failed" || !!paymentIntentId;
  return { paymentAttempted, status: paymentAttempted ? "failed" : "expired" };
}
