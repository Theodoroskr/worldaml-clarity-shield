import { describe, expect, it } from "vitest";
import {
  canApprove, canRejectOrReturn, CRA_QUESTIONS, DEFAULT_CRA_POLICY, deriveScreeningState,
  evaluateAssessment, isPepStatus, nextReviewDate, toCountryRisk, ratingForScore, type CraEvaluationInput, type ScreeningSummary,
} from "../../supabase/functions/_shared/craScoring";
import { requirementFor } from "@/lib/suite/moduleRoutes";

const NOW = new Date("2027-01-02T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const clear = (days = 1): ScreeningSummary =>
  deriveScreeningState({ searchStatus: "completed", caseStatus: "no_potential_matches", checkedAt: daysAgo(days), confirmedCategories: [] }, NOW);

const lowestAnswers = (type: "individual" | "business") => ({
  ...Object.fromEntries(CRA_QUESTIONS[type].map((q) => [q.id, q.options[0].value])),
  purpose: "Personal current account for salary",
});

const individual = (over: Partial<CraEvaluationInput> = {}): CraEvaluationInput => ({
  subjectType: "individual", inputs: lowestAnswers("individual"), countries: [{ code: "CY", risk: null }],
  customerPep: false, screening: clear(), relatedParties: [], now: NOW, ...over,
});

describe("risk bands", () => {
  it("rates 0-39 Low, 40-69 Medium and 70-100 High", () => {
    expect([0, 39, 40, 69, 70, 100].map((s) => ratingForScore(s))).toEqual(["low", "low", "medium", "medium", "high", "high"]);
  });
});

describe("screening freshness", () => {
  it("accepts a result up to 60 days old and asks for a re-screen after that", () => {
    expect(clear(60).state).toBe("no_matches_returned");
    expect(clear(61).state).toBe("stale");
  });
  it("tells apart never screened, failed, open and confirmed results", () => {
    expect(deriveScreeningState(null, NOW).state).toBe("not_screened");
    expect(deriveScreeningState({ searchStatus: "failed", caseStatus: null, checkedAt: daysAgo(1), confirmedCategories: [] }, NOW).state).toBe("screening_failed");
    expect(deriveScreeningState({ searchStatus: "completed", caseStatus: "review_in_progress", checkedAt: daysAgo(90), confirmedCategories: [] }, NOW).state).toBe("potential_match_under_review");
    expect(deriveScreeningState({ searchStatus: "completed", caseStatus: "match_confirmed", checkedAt: daysAgo(2), confirmedCategories: ["pep_rca"] }, NOW).state).toBe("match_confirmed");
  });
});

describe("review cadence", () => {
  it("schedules Low in 36, Medium in 18 and High in 12 months", () => {
    expect(nextReviewDate("low", NOW)).toBe("2030-01-02");
    expect(nextReviewDate("medium", NOW)).toBe("2028-07-02");
    expect(nextReviewDate("high", NOW)).toBe("2028-01-02");
  });
});

describe("assessment status", () => {
  it("is ready and Low for a complete, clean individual", () => {
    const ev = evaluateAssessment(individual());
    expect(ev).toMatchObject({ outcome: "ready", recommendedRating: "low", score: 0, sofRequired: false });
  });
  it("is incomplete without answers, without screening, or with a stale screening", () => {
    expect(evaluateAssessment(individual({ inputs: {} })).outcome).toBe("incomplete");
    expect(evaluateAssessment(individual({ screening: deriveScreeningState(null, NOW) })).outcome).toBe("incomplete");
    expect(evaluateAssessment(individual({ screening: clear(61) })).outcome).toBe("incomplete");
  });
  it("is on hold while a potential match is under review", () => {
    const screening = deriveScreeningState({ searchStatus: "completed", caseStatus: "potential_matches_require_review", checkedAt: daysAgo(1), confirmedCategories: [] }, NOW);
    expect(evaluateAssessment(individual({ screening })).outcome).toBe("on_hold");
  });
  it("forces High for a confirmed sanctions match or a black-listed country", () => {
    const screening = deriveScreeningState({ searchStatus: "completed", caseStatus: "match_confirmed", checkedAt: daysAgo(1), confirmedCategories: ["sanctions"] }, NOW);
    expect(evaluateAssessment(individual({ screening })).recommendedRating).toBe("high");
    expect(evaluateAssessment(individual({ countries: [{ code: "IR", risk: "black" }] })).recommendedRating).toBe("high");
  });
  it("rolls owners' screening up into a company assessment", () => {
    const base = { subjectType: "business" as const, inputs: lowestAnswers("business") };
    const party = { name: "A. Owner", isPep: false, screening: "clear" as const, screenedAt: daysAgo(3), verified: true };
    expect(evaluateAssessment(individual({ ...base, relatedParties: [] })).outcome).toBe("incomplete");
    expect(evaluateAssessment(individual({ ...base, relatedParties: [party] })).outcome).toBe("ready");
    expect(evaluateAssessment(individual({ ...base, relatedParties: [{ ...party, screening: "not_screened", screenedAt: null }] })).outcome).toBe("incomplete");
    expect(evaluateAssessment(individual({ ...base, relatedParties: [{ ...party, screening: "potential_match" }] })).outcome).toBe("on_hold");
    expect(evaluateAssessment(individual({ ...base, relatedParties: [{ ...party, screening: "sanctions" }] })).recommendedRating).toBe("high");
  });
});

describe("Source of Funds evidence", () => {
  it("is required for a PEP, a high-risk country and a High rating, and not otherwise", () => {
    expect(evaluateAssessment(individual()).sofRequired).toBe(false);
    expect(evaluateAssessment(individual({ customerPep: true })).sofReasons).toContain("Political exposure");
    expect(evaluateAssessment(individual({ countries: [{ code: "AE", risk: "grey" }] })).sofReasons).toContain("High-risk country");
    expect(evaluateAssessment(individual({ countries: [{ code: "IR", risk: "black" }] })).sofReasons).toContain("High risk rating");
    expect(evaluateAssessment(individual({ countries: [{ code: "RU", risk: "enhanced" }] })).sofRequired).toBe(false);
  });
  it("never rates a politically exposed customer Low", () => {
    expect(evaluateAssessment(individual({ customerPep: true })).recommendedRating).toBe("medium");
  });
  it("blocks approval until the evidence is verified", () => {
    const evaluation = evaluateAssessment(individual({ customerPep: true }));
    const args = { role: "mlro" as const, recommended: evaluation.recommendedRating, finalRating: evaluation.recommendedRating, evaluation };
    expect(canApprove({ ...args, sofVerified: false }).allowed).toBe(false);
    expect(canApprove({ ...args, sofVerified: true }).allowed).toBe(true);
  });
});

describe("stored customer values", () => {
  it("treats the default 'no' as not politically exposed and real values as exposed", () => {
    expect([null, "", "no", "none"].map(isPepStatus)).toEqual([false, false, false, false]);
    expect(["yes", "pep_class_1", "rca", "former_pep"].map(isPepStatus)).toEqual([true, true, true, true]);
  });
  it("scores only black, grey and enhanced countries", () => {
    expect(["black", "grey", "enhanced", "standard", null].map(toCountryRisk)).toEqual(["black", "grey", "enhanced", null, null]);
  });
});

describe("who may decide", () => {
  const evaluation = evaluateAssessment(individual({ countries: [{ code: "AE", risk: "grey" }], inputs: { ...lowestAnswers("individual"), funds_origin: "unclear" } }));
  const args = { recommended: evaluation.recommendedRating, evaluation, sofVerified: true };

  it("starts from a Medium recommendation", () => expect(evaluation.recommendedRating).toBe("medium"));
  it("lets a compliance officer approve Low or Medium but not an analyst", () => {
    expect(canApprove({ ...args, role: "compliance_officer", finalRating: "medium" }).allowed).toBe(true);
    expect(canApprove({ ...args, role: "analyst", finalRating: "medium" }).allowed).toBe(false);
    expect(canApprove({ ...args, role: "viewer", finalRating: "medium" }).allowed).toBe(false);
  });
  it("reserves High and downward overrides for the MLRO or an admin", () => {
    const reason = "Long-standing client with documented income";
    expect(canApprove({ ...args, role: "compliance_officer", finalRating: "high", reason }).allowed).toBe(false);
    expect(canApprove({ ...args, role: "compliance_officer", finalRating: "low", reason }).allowed).toBe(false);
    expect(canApprove({ ...args, role: "mlro", finalRating: "high", reason }).allowed).toBe(true);
    expect(canApprove({ ...args, role: "admin", finalRating: "low", reason }).allowed).toBe(true);
  });
  it("requires a reason for any override, rejection or send-back", () => {
    expect(canApprove({ ...args, role: "mlro", finalRating: "low" }).allowed).toBe(false);
    expect(canRejectOrReturn("mlro", "no").allowed).toBe(false);
    expect(canRejectOrReturn("mlro", "Ownership documents are missing").allowed).toBe(true);
    expect(canRejectOrReturn("analyst", "Ownership documents are missing").allowed).toBe(false);
  });
  it("never approves an assessment that is incomplete or on hold", () => {
    const open = evaluateAssessment(individual({ screening: deriveScreeningState(null, NOW) }));
    expect(canApprove({ role: "admin", recommended: open.recommendedRating, finalRating: open.recommendedRating, evaluation: open, sofVerified: true }).allowed).toBe(false);
  });
});

describe("module access", () => {
  it("opens Risk Assessments with either KYC/KYB or Screening", () => {
    expect(requirementFor("/suite/risk-assessments/new")).toEqual(["screening", "kyc_kyb"]);
  });
  it("keeps the default rules at the owner's chosen values", () => {
    expect(DEFAULT_CRA_POLICY).toMatchObject({
      bands: { mediumFrom: 40, highFrom: 70 }, freshnessDays: 60,
      cadenceMonths: { low: 36, medium: 18, high: 12 }, seniorRoles: ["admin", "mlro"],
    });
  });
});
