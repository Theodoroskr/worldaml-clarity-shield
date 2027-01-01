import { describe, expect, it } from "vitest";
import { CERTIFICATE_TOKEN_PATTERN, CERTIFICATE_PRICES, certificatePdfAllowed, certificateSessionPaid } from "../../supabase/functions/_shared/certificatePricing";
import { convertEurCents } from "@/lib/academyFx";
const paid = { mode: "payment", status: "complete", payment_status: "paid", currency: "eur", amount_total: 499, metadata: { kind: "certificate_pdf", user_id: "learner", certificate_id: "award" } };
describe("optional free-course PDF purchase", () => {
  it("accepts original 12-character certificate tokens", () => expect(CERTIFICATE_TOKEN_PATTERN.test("abc123def456")).toBe(true));
  it("accepts current 32-character certificate tokens", () => expect(CERTIFICATE_TOKEN_PATTERN.test("ab".repeat(16))).toBe(true));
  it("rejects invalid certificate token formats", () => expect(CERTIFICATE_TOKEN_PATTERN.test("not-a-certificate")).toBe(false));
  it("charges €4.99 exactly, with existing regional conversion", () => {
    expect(CERTIFICATE_PRICES.eur.amount).toBe(499);
    for (const currency of ["eur", "usd", "gbp", "inr"] as const) expect(CERTIFICATE_PRICES[currency].amount).toBe(convertEurCents(499, currency));
  });
  it("preserves existing, paid-course and Annual Pass included PDFs", () => expect(certificatePdfAllowed(true, false)).toBe(true));
  it("blocks unpaid new free-course PDFs", () => expect(certificatePdfAllowed(false, true, "pending")).toBe(false));
  it("unlocks a paid upgrade for its owner", () => expect(certificatePdfAllowed(false, true, "paid")).toBe(true));
  it("never grants another visitor access to a purchased upgrade", () => expect(certificatePdfAllowed(false, false, "paid")).toBe(false));
  it("accepts a complete paid session for the same learner and certificate", () => expect(certificateSessionPaid(paid, "learner", "award")).toBe(true));
  it.each([
    ["unpaid", { payment_status: "unpaid" }], ["incomplete", { status: "open" }],
    ["wrong price", { amount_total: 1 }], ["unsupported currency", { currency: "cad" }],
    ["subscription", { mode: "subscription" }], ["another product", { metadata: { ...paid.metadata, kind: "annual_pass" } }],
  ])("rejects %s checkout", (_, overrides) => expect(certificateSessionPaid({ ...paid, ...overrides }, "learner", "award")).toBe(false));
  it("rejects another learner's session", () => expect(certificateSessionPaid(paid, "other", "award")).toBe(false));
  it("rejects another certificate's session", () => expect(certificateSessionPaid(paid, "learner", "other")).toBe(false));
});
