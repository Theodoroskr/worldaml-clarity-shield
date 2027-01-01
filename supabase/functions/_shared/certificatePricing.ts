export const CERTIFICATE_TOKEN_PATTERN = /^(?:[a-f0-9]{12}|[a-f0-9]{32})$/i;
export const CERTIFICATE_PRICES = {
  eur: { amount: 499, price: "price_1UtE8gLz1lUQpGdDOgjRWThn" },
  usd: { amount: 539, price: "price_1UtE92Lz1lUQpGdDoyBBDhfq" },
  gbp: { amount: 429, price: "price_1UtE93Lz1lUQpGdD0Jf0G9Kx" },
  inr: { amount: 44910, price: "price_1UtE93Lz1lUQpGdDc3c3TsqL" },
} as const;
export function certificatePdfAllowed(included: boolean, owner: boolean, paymentStatus?: string) {
  return included || (owner && paymentStatus === "paid");
}
export function certificateSessionPaid(session: any, userId: string, certificateId: string) {
  const price = CERTIFICATE_PRICES[session.currency as keyof typeof CERTIFICATE_PRICES];
  return !!price && session.mode === "payment" && session.status === "complete" && session.payment_status === "paid" &&
    session.metadata?.kind === "certificate_pdf" && session.metadata?.user_id === userId &&
    session.metadata?.certificate_id === certificateId && session.amount_total === price.amount;
}
