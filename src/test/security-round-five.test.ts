import { describe, expect, it } from "vitest";
import { needsReopenFirst } from "../../supabase/functions/screening-decision/seniorReview";
import { resolveBuyerOrg } from "../../supabase/functions/_shared/buyerOrg";
import { isUnclaimedGuestAccount } from "../../supabase/functions/_shared/guestCheckout";
import { isInviteWithinCompany } from "../../supabase/functions/_shared/inviteBounds";
import { chargeReversed } from "../../supabase/functions/_shared/screeningExtras";

describe("a decided screening match", () => {
  it("cannot be flipped without reopening it first", () => {
    expect(needsReopenFirst("confirmed", "false_positive")).toBe(true);
    expect(needsReopenFirst("false_positive", "confirm_match")).toBe(true);
  });
  it("can be reopened, and undecided matches are unaffected", () => {
    expect(needsReopenFirst("confirmed", "reopen")).toBe(false);
    expect(needsReopenFirst("review_required", "false_positive")).toBe(false);
  });
});

describe("who a Screening purchase belongs to", () => {
  it("refuses a team member who does not administer their company", () => {
    expect(resolveBuyerOrg([{ organization_id: "a", role: "analyst" }])).toEqual({ orgId: null, refused: true });
  });
  it("uses the company the buyer administers", () => {
    expect(resolveBuyerOrg([{ organization_id: "a", role: "viewer" }, { organization_id: "b", role: "admin" }]))
      .toEqual({ orgId: "b", refused: false });
  });
  it("lets a buyer with no company get a new one", () => {
    expect(resolveBuyerOrg([])).toEqual({ orgId: null, refused: false });
  });
});

describe("guest Academy checkout", () => {
  const shell = { user_metadata: { source: "academy_guest_checkout" }, last_sign_in_at: null, email_confirmed_at: null };
  it("reuses only an account nobody has claimed", () => {
    expect(isUnclaimedGuestAccount(shell)).toBe(true);
    expect(isUnclaimedGuestAccount({ ...shell, last_sign_in_at: "2026-01-01" })).toBe(false);
    expect(isUnclaimedGuestAccount({ user_metadata: {}, last_sign_in_at: null, email_confirmed_at: null })).toBe(false);
  });
});

describe("client invitations", () => {
  it("stay on the company's own email domain", () => {
    expect(isInviteWithinCompany("new@acme.com", ["owner@acme.com"])).toBe(true);
    expect(isInviteWithinCompany("someone@other.com", ["owner@acme.com", null])).toBe(false);
  });
});

describe("refunded extra packs", () => {
  it("are withdrawn on a full refund or a dispute, not a partial refund", () => {
    expect(chargeReversed("charge.refunded", { refunded: true })).toBe(true);
    expect(chargeReversed("charge.dispute.created", {})).toBe(true);
    expect(chargeReversed("charge.refunded", { refunded: false, amount_captured: 15000, amount_refunded: 5000 })).toBe(false);
  });
});
