import { describe, it, expect } from "vitest";
import {
  EXTRA_SESSION_KIND, canBuyExtras, creditExtraPack, extraExpiry, paidExtraSession,
} from "../../supabase/functions/_shared/screeningExtras";
import { activeExtraTotals, screeningUsageWindow } from "@/lib/suite/screeningExtras";
import { LIMIT_PRESETS, parseLimit } from "@/components/admin/ScreeningLimitsDialog";

const NOW = new Date("2027-01-02T12:00:00Z");
const session = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
  id: "cs_test_extra_1",
  mode: "payment",
  status: "complete",
  payment_status: "paid",
  currency: "eur",
  amount_subtotal: 15000,
  amount_total: 15000,
  metadata: {
    kind: EXTRA_SESSION_KIND, user_id: "user-1", organisation_id: "org-1",
    pack_key: "searches_100", pack_kind: "searches", quantity: "100", price_cents: "15000", ...meta,
  },
  ...over,
});

function fakeAdmin(periodEnd: string | null, insertError: { code: string } | null = null) {
  const inserts: Record<string, unknown[]> = {};
  return {
    inserts,
    from(table: string) {
      return {
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { current_period_end: periodEnd } }) }) }) }),
        insert: async (row: unknown) => {
          if (table === "screening_quota_extras" && insertError) return { error: insertError };
          (inserts[table] ||= []).push(row);
          return { error: null };
        },
      };
    },
  };
}

describe("who can buy extra Screening packs", () => {
  it("allows an active paid plan", () => {
    expect(canBuyExtras({ status: "active", plan: "starter", current_period_end: "2027-11-01T00:00:00Z" }, NOW)).toBe(true);
  });
  it("refuses the free demo, trials, suspended access and lapsed plans", () => {
    expect(canBuyExtras({ status: "active", plan: "demo" }, NOW)).toBe(false);
    expect(canBuyExtras({ status: "trial", plan: "trial" }, NOW)).toBe(false);
    expect(canBuyExtras({ status: "suspended", plan: "starter" }, NOW)).toBe(false);
    expect(canBuyExtras({ status: "active", plan: "starter", current_period_end: "2026-12-01T00:00:00Z" }, NOW)).toBe(false);
    expect(canBuyExtras(null, NOW)).toBe(false);
  });
});

describe("how long an extra pack lasts", () => {
  it("runs until the plan year ends", () => {
    expect(extraExpiry("2027-11-13T03:39:11.000Z", NOW)).toBe("2027-11-13T03:39:11.000Z");
  });
  it("runs 12 months when there is no future renewal date", () => {
    expect(extraExpiry(null, NOW)).toBe("2028-01-02T12:00:00.000Z");
    expect(extraExpiry("2026-12-01T00:00:00Z", NOW)).toBe("2028-01-02T12:00:00.000Z");
  });
});

describe("crediting a purchased pack", () => {
  it("accepts only a completed, paid checkout for the recorded price", () => {
    expect(paidExtraSession(session())).toMatchObject({ organisationId: "org-1", kind: "searches", quantity: 100, amountCents: 15000 });
    expect(paidExtraSession(session({ payment_status: "unpaid" }))).toBeNull();
    expect(paidExtraSession(session({ status: "open" }))).toBeNull();
    expect(paidExtraSession(session({ mode: "subscription" }))).toBeNull();
    expect(paidExtraSession(session({ amount_subtotal: 100 }))).toBeNull();
    expect(paidExtraSession(session({}, { kind: "certificate_pdf" }))).toBeNull();
    expect(paidExtraSession(session({}, { quantity: "0" }))).toBeNull();
  });

  it("adds the allowance to the buyer's organisation until the plan year ends", async () => {
    const admin = fakeAdmin("2027-11-13T00:00:00.000Z");
    expect(await creditExtraPack(admin, session(), NOW)).toBe("credited");
    expect(admin.inserts.screening_quota_extras).toEqual([expect.objectContaining({
      organisation_id: "org-1", kind: "searches", quantity: 100, source: "purchase",
      stripe_session_id: "cs_test_extra_1", amount_cents: 15000, expires_at: "2027-11-13T00:00:00.000Z",
    })]);
  });

  it("never credits the same payment twice or an unpaid checkout", async () => {
    const repeat = fakeAdmin(null, { code: "23505" });
    expect(await creditExtraPack(repeat, session(), NOW)).toBe("already");
    expect(repeat.inserts.product_purchase_notifications).toBeUndefined();
    const unpaid = fakeAdmin(null);
    expect(await creditExtraPack(unpaid, session({ payment_status: "unpaid" }), NOW)).toBe("not_paid");
    expect(unpaid.inserts.screening_quota_extras).toBeUndefined();
  });
});

describe("allowance shown to the client and admin", () => {
  it("counts only extras that are neither withdrawn nor expired", () => {
    expect(activeExtraTotals([
      { kind: "searches", quantity: 100, expires_at: "2027-06-01T00:00:00Z", revoked_at: null },
      { kind: "searches", quantity: 500, expires_at: "2026-06-01T00:00:00Z", revoked_at: null },
      { kind: "searches", quantity: 50, expires_at: null, revoked_at: "2026-12-30T00:00:00Z" },
      { kind: "monitoring", quantity: 100, expires_at: null, revoked_at: null },
    ], NOW)).toEqual({ searches: 100, monitoring: 100 });
  });
  it("measures usage over the 12 months ending on the renewal date", () => {
    expect(screeningUsageWindow("2027-11-13T00:00:00.000Z")).toEqual({
      start: "2026-11-13T00:00:00.000Z", end: "2027-11-13T00:00:00.000Z",
    });
  });
  it("offers the paid packages as admin limit presets", () => {
    const starter = LIMIT_PRESETS.find((p) => p.key === "starter");
    expect([starter?.searchQuotaAnnual, starter?.monitorQuota]).toEqual([1000, 200]);
    expect(LIMIT_PRESETS.some((p) => p.key === "enterprise")).toBe(false);
  });
  it("treats a blank admin limit as unlimited and rejects non-numbers", () => {
    expect(parseLimit("")).toBeNull();
    expect(parseLimit(" 250 ")).toBe(250);
    expect(parseLimit("-5")).toBeUndefined();
    expect(parseLimit("1.5")).toBeUndefined();
  });
});
