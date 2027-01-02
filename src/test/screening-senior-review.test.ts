import { describe, expect, it } from "vitest";
import { canDecideOnMatch } from "../../supabase/functions/screening-decision/seniorReview";

describe("closing an escalated screening match", () => {
  it("refuses analysts and view-only members", () => {
    expect(canDecideOnMatch("escalated", "false_positive", "analyst")).toBe(false);
    expect(canDecideOnMatch("escalated", "confirm_match", "viewer")).toBe(false);
    expect(canDecideOnMatch("escalated", "reopen", undefined)).toBe(false);
  });

  it("allows an MLRO, compliance officer or organisation admin", () => {
    for (const role of ["mlro", "compliance_officer", "admin"]) {
      expect(canDecideOnMatch("escalated", "false_positive", role)).toBe(true);
    }
  });

  it("leaves matches that are not escalated open to the whole team", () => {
    expect(canDecideOnMatch("review_required", "false_positive", "analyst")).toBe(true);
  });
});
