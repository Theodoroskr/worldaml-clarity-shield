// Customer Risk Assessment rules. Single source for the cra-assess function,
// the Suite screens and the tests. Pure TypeScript: no Deno or browser APIs.

export type CraRating = "low" | "medium" | "high";
export type CraSubjectType = "individual" | "business";
export type CraRole = "admin" | "mlro" | "compliance_officer" | "analyst" | "viewer";
export type CraStatus =
  | "incomplete" | "on_hold" | "ready" | "pending_review"
  | "approved" | "rejected" | "superseded";

export type ScreeningState =
  | "not_screened"
  | "screening_failed"
  | "stale"
  | "no_matches_returned"
  | "matches_cleared"
  | "potential_match_under_review"
  | "match_confirmed";

export interface CraPolicy {
  version: number;
  /** Score at which Medium and High begin; below mediumFrom is Low. */
  bands: { mediumFrom: number; highFrom: number };
  /** A screening result older than this must be re-run before a decision. */
  freshnessDays: number;
  /** Months until the next periodic review, by final rating. */
  cadenceMonths: Record<CraRating, number>;
  /** Conditions that require verified Source of Funds / Wealth before approval. */
  sofTriggers: { highRating: boolean; pep: boolean; highRiskJurisdiction: boolean };
  reviewerRoles: CraRole[];
  /** Roles allowed to approve a High rating or lower the recommended rating. */
  seniorRoles: CraRole[];
}

export const DEFAULT_CRA_POLICY: CraPolicy = {
  version: 1,
  bands: { mediumFrom: 40, highFrom: 70 },
  freshnessDays: 60,
  cadenceMonths: { low: 36, medium: 18, high: 12 },
  sofTriggers: { highRating: true, pep: true, highRiskJurisdiction: true },
  reviewerRoles: ["admin", "mlro", "compliance_officer"],
  seniorRoles: ["admin", "mlro"],
};

export function resolvePolicy(config: unknown, version?: number): CraPolicy {
  const c = (config && typeof config === "object" ? config : {}) as Partial<CraPolicy>;
  const d = DEFAULT_CRA_POLICY;
  return {
    version: version ?? c.version ?? d.version,
    bands: { ...d.bands, ...(c.bands ?? {}) },
    freshnessDays: typeof c.freshnessDays === "number" ? c.freshnessDays : d.freshnessDays,
    cadenceMonths: { ...d.cadenceMonths, ...(c.cadenceMonths ?? {}) },
    sofTriggers: { ...d.sofTriggers, ...(c.sofTriggers ?? {}) },
    reviewerRoles: Array.isArray(c.reviewerRoles) ? c.reviewerRoles : d.reviewerRoles,
    seniorRoles: Array.isArray(c.seniorRoles) ? c.seniorRoles : d.seniorRoles,
  };
}

// ── Questionnaire ───────────────────────────────────────────────────────────

export interface CraOption { value: string; label: string; points: number; pep?: boolean }
export interface CraQuestion { id: string; label: string; options: CraOption[] }

/** Political exposure alone puts a customer at Medium or above. */
const PEP_POINTS = 40;

const PEP_QUESTION = (label: string): CraQuestion => ({
  id: "pep_declared",
  label,
  options: [
    { value: "no", label: "No", points: 0 },
    { value: "yes", label: "Yes", points: PEP_POINTS, pep: true },
  ],
});

const ACTIVITY: CraQuestion = {
  id: "expected_activity",
  label: "Expected value and volume of activity",
  options: [
    { value: "low", label: "Low", points: 0 },
    { value: "moderate", label: "Moderate", points: 5 },
    { value: "high", label: "High value or high volume", points: 10 },
  ],
};

const CROSS_BORDER: CraQuestion = {
  id: "cross_border",
  label: "Cross-border activity",
  options: [
    { value: "none", label: "None or occasional", points: 0 },
    { value: "standard", label: "Regular, with standard-risk countries", points: 3 },
    { value: "high_risk", label: "With high-risk countries", points: 10 },
  ],
};

export const CRA_QUESTIONS: Record<CraSubjectType, CraQuestion[]> = {
  individual: [
    {
      id: "occupation_risk",
      label: "Occupation or sector",
      options: [
        { value: "standard", label: "Standard (employed, retired, professional)", points: 0 },
        { value: "elevated", label: "Elevated (self-employed, cash handling)", points: 6 },
        { value: "high", label: "Higher risk (gambling, crypto, arms, precious metals)", points: 12 },
      ],
    },
    PEP_QUESTION("Politically exposed person, or a relative or close associate of one"),
    {
      id: "funds_origin",
      label: "Origin of funds",
      options: [
        { value: "documented", label: "Salary or savings, documented", points: 0 },
        { value: "business", label: "Business income or investments", points: 5 },
        { value: "unclear", label: "Unclear, third-party or cash", points: 15 },
      ],
    },
    ACTIVITY,
    {
      id: "delivery_channel",
      label: "How the customer was onboarded",
      options: [
        { value: "face_to_face", label: "Face to face", points: 0 },
        { value: "remote_verified", label: "Remote, with verified identity", points: 3 },
        { value: "remote_unverified", label: "Remote without verification, or through an intermediary", points: 8 },
      ],
    },
    CROSS_BORDER,
  ],
  business: [
    {
      id: "industry_risk",
      label: "Industry",
      options: [
        { value: "standard", label: "Standard", points: 0 },
        { value: "elevated", label: "Elevated (real estate, high-value goods, professional services)", points: 8 },
        { value: "high", label: "Higher risk (gambling, crypto, money services, arms)", points: 15 },
      ],
    },
    {
      id: "ownership_complexity",
      label: "Ownership structure",
      options: [
        { value: "simple", label: "Simple and transparent", points: 0 },
        { value: "layered", label: "Several layers or countries", points: 8 },
        { value: "complex", label: "Complex or opaque (nominees, trusts, bearer shares)", points: 15 },
      ],
    },
    PEP_QUESTION("An owner, director or controller is a politically exposed person"),
    {
      id: "funds_origin",
      label: "Origin of funds",
      options: [
        { value: "documented", label: "Trading revenue, documented", points: 0 },
        { value: "funding", label: "Investor or group funding", points: 5 },
        { value: "unclear", label: "Unclear or third-party", points: 15 },
      ],
    },
    ACTIVITY,
    {
      id: "cash_intensity",
      label: "Cash handling",
      options: [
        { value: "none", label: "Little or none", points: 0 },
        { value: "partial", label: "Part of the business", points: 5 },
        { value: "mostly", label: "Mostly cash", points: 10 },
      ],
    },
    CROSS_BORDER,
  ],
};

/** Free-text answer every assessment needs. */
export const CRA_PURPOSE_FIELD = "purpose";
export const CRA_PURPOSE_MIN = 10;

// ── Rating helpers ──────────────────────────────────────────────────────────

const RANK: Record<CraRating, number> = { low: 0, medium: 1, high: 2 };
export const ratingRank = (r: CraRating) => RANK[r];
export const isRating = (v: unknown): v is CraRating => v === "low" || v === "medium" || v === "high";

export function ratingForScore(score: number, policy: CraPolicy = DEFAULT_CRA_POLICY): CraRating {
  if (score >= policy.bands.highFrom) return "high";
  if (score >= policy.bands.mediumFrom) return "medium";
  return "low";
}

export function nextReviewDate(rating: CraRating, from: Date, policy: CraPolicy = DEFAULT_CRA_POLICY): string {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + policy.cadenceMonths[rating]);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

// ── Screening ───────────────────────────────────────────────────────────────

export type ScreeningCategory = "sanctions" | "pep_rca" | "warnings" | "adverse_media";

export interface ScreeningFacts {
  /** Latest search for the customer, or null when none exists. */
  searchStatus: string | null;
  caseStatus: string | null;
  caseReference?: string | null;
  /** Most recent time the result was produced or re-checked by monitoring. */
  checkedAt: string | null;
  confirmedCategories: ScreeningCategory[];
}

export interface ScreeningSummary extends ScreeningFacts {
  state: ScreeningState;
  ageDays: number | null;
}

const UNDER_REVIEW = new Set([
  "potential_matches_require_review", "review_in_progress", "escalated",
  "monitoring_update_requires_review",
]);

export function deriveScreeningState(
  facts: ScreeningFacts | null,
  now: Date,
  policy: CraPolicy = DEFAULT_CRA_POLICY,
): ScreeningSummary {
  const empty: ScreeningFacts = {
    searchStatus: null, caseStatus: null, caseReference: null, checkedAt: null, confirmedCategories: [],
  };
  if (!facts || !facts.searchStatus) return { ...empty, state: "not_screened", ageDays: null };

  const checked = facts.checkedAt ? new Date(facts.checkedAt) : null;
  const ageDays = checked && !Number.isNaN(checked.getTime())
    ? Math.floor((now.getTime() - checked.getTime()) / 86_400_000)
    : null;
  const done = (state: ScreeningState): ScreeningSummary => ({ ...facts, state, ageDays });

  if (facts.caseStatus === "screening_failed" || facts.searchStatus !== "completed" || !facts.caseStatus) {
    return done("screening_failed");
  }
  // An open match always wins: it blocks a decision however recent it is.
  if (UNDER_REVIEW.has(facts.caseStatus)) return done("potential_match_under_review");
  if (ageDays === null || ageDays > policy.freshnessDays) return done("stale");
  if (facts.caseStatus === "match_confirmed" || facts.confirmedCategories.length > 0) {
    return done("match_confirmed");
  }
  if (facts.caseStatus === "no_potential_matches") return done("no_matches_returned");
  return done("matches_cleared");
}

/** Customer records store 'no' by default; only a real exposure value counts. */
export function isPepStatus(value: unknown): boolean {
  const v = String(value ?? "").trim().toLowerCase();
  return !["", "no", "none", "false", "n/a"].includes(v);
}

/** Only the three risk lists score; anything else is a standard country. */
export function toCountryRisk(value: unknown): CountryRisk {
  return value === "black" || value === "grey" || value === "enhanced" ? value : null;
}

// ── Evaluation ──────────────────────────────────────────────────────────────

export type CountryRisk = "black" | "grey" | "enhanced" | null;

export type PartyScreening = "not_screened" | "clear" | "pep" | "sanctions" | "adverse_media" | "potential_match";

export interface RelatedParty {
  name: string;
  isPep: boolean;
  screening: PartyScreening;
  screenedAt: string | null;
  verified: boolean;
}

export interface CraEvaluationInput {
  subjectType: CraSubjectType;
  inputs: Record<string, unknown>;
  /** Risk list entry for each country linked to the customer. */
  countries: { code: string; risk: CountryRisk }[];
  customerPep: boolean;
  screening: ScreeningSummary;
  relatedParties: RelatedParty[];
  policy?: CraPolicy;
  now?: Date;
}

export interface CraFactor { key: string; label: string; points: number; detail: string }
export interface CraBlocker { code: string; message: string }

export interface CraEvaluation {
  score: number;
  recommendedRating: CraRating;
  factors: CraFactor[];
  forcedHigh: string[];
  /** incomplete: information missing; on_hold: open match; ready: can be submitted. */
  outcome: "incomplete" | "on_hold" | "ready";
  blockers: CraBlocker[];
  sofRequired: boolean;
  sofReasons: string[];
  pep: boolean;
  highRiskJurisdiction: boolean;
}

const COUNTRY_POINTS: Record<Exclude<CountryRisk, null>, { points: number; label: string }> = {
  black: { points: 40, label: "on the FATF black list" },
  grey: { points: 25, label: "on the FATF grey list" },
  enhanced: { points: 15, label: "under enhanced scrutiny" },
};

export function evaluateAssessment(input: CraEvaluationInput): CraEvaluation {
  const policy = input.policy ?? DEFAULT_CRA_POLICY;
  const factors: CraFactor[] = [];
  const blockers: CraBlocker[] = [];
  const forcedHigh: string[] = [];
  let pep = input.customerPep;
  let onHold = false;

  // Questionnaire
  const missing: string[] = [];
  for (const q of CRA_QUESTIONS[input.subjectType]) {
    const opt = q.options.find((o) => o.value === input.inputs[q.id]);
    if (!opt) { missing.push(q.label); continue; }
    if (opt.pep) pep = true;
    if (opt.points > 0 && !opt.pep) {
      factors.push({ key: q.id, label: q.label, points: opt.points, detail: opt.label });
    }
  }
  const purpose = String(input.inputs[CRA_PURPOSE_FIELD] ?? "").trim();
  if (purpose.length < CRA_PURPOSE_MIN) missing.push("Purpose of the relationship");
  if (missing.length) {
    blockers.push({ code: "answers_missing", message: `Answer: ${missing.join("; ")}.` });
  }

  // Geography: the riskiest linked country counts once.
  const risky = input.countries
    .filter((c) => c.risk)
    .sort((a, b) => COUNTRY_POINTS[b.risk!].points - COUNTRY_POINTS[a.risk!].points);
  if (!input.countries.length) {
    blockers.push({ code: "country_missing", message: "Record the customer's country." });
  }
  const highRiskJurisdiction = risky.some((c) => c.risk === "black" || c.risk === "grey");
  if (risky.length) {
    const top = risky[0];
    const info = COUNTRY_POINTS[top.risk!];
    factors.push({ key: "geography", label: "Country risk", points: info.points, detail: `${top.code} is ${info.label}` });
    if (top.risk === "black") forcedHigh.push(`${top.code} is on the FATF black list`);
  }

  // Screening
  const s = input.screening;
  switch (s.state) {
    case "not_screened":
      blockers.push({ code: "not_screened", message: "Run a screening check for this customer." });
      break;
    case "screening_failed":
      blockers.push({ code: "screening_failed", message: "The last screening check failed. Run it again." });
      break;
    case "stale":
      blockers.push({
        code: "screening_stale",
        message: `The screening result is older than ${policy.freshnessDays} days. Run it again.`,
      });
      break;
    case "potential_match_under_review":
      onHold = true;
      blockers.push({ code: "match_under_review", message: "Resolve the potential matches in the screening case first." });
      break;
    case "match_confirmed": {
      const c = new Set(s.confirmedCategories);
      if (c.has("sanctions")) {
        factors.push({ key: "screening_sanctions", label: "Screening", points: 100, detail: "Confirmed sanctions match" });
        forcedHigh.push("Confirmed sanctions match");
      }
      if (c.has("pep_rca")) {
        pep = true;
        factors.push({ key: "screening_pep", label: "Screening", points: PEP_POINTS, detail: "Confirmed PEP or close-associate match" });
      }
      if (c.has("warnings") || c.has("adverse_media")) {
        factors.push({ key: "screening_adverse", label: "Screening", points: 20, detail: "Confirmed warning or adverse media match" });
      }
      if (!c.size) {
        factors.push({ key: "screening_confirmed", label: "Screening", points: 20, detail: "Confirmed match" });
      }
      break;
    }
    default:
      break;
  }

  // Owners, directors and controllers of a company: their screening rolls up.
  if (input.subjectType === "business") {
    const parties = input.relatedParties;
    const names = (list: RelatedParty[]) => list.map((p) => p.name).join(", ");
    if (!parties.length) {
      blockers.push({ code: "owners_missing", message: "Record at least one owner, director or controller." });
    }
    const unscreened = parties.filter((p) => {
      if (p.screening === "not_screened" || !p.screenedAt) return true;
      if (p.screening === "potential_match") return false;
      const age = (input.now ?? new Date()).getTime() - new Date(p.screenedAt).getTime();
      return !(age <= policy.freshnessDays * 86_400_000);
    });
    if (unscreened.length) {
      blockers.push({
        code: "owners_not_screened",
        message: `Screen these owners or controllers (none, or older than ${policy.freshnessDays} days): ${names(unscreened)}.`,
      });
    }
    const open = parties.filter((p) => p.screening === "potential_match");
    if (open.length) {
      onHold = true;
      blockers.push({ code: "match_under_review", message: `Resolve the potential match on ${names(open)}.` });
    }
    const flagged = parties.filter((p) => p.screening === "sanctions");
    if (flagged.length) {
      factors.push({
        key: "party_sanctions", label: "Owners and controllers", points: 100,
        detail: `Sanctions match on ${names(flagged)}`,
      });
      forcedHigh.push("An owner or controller has a sanctions match");
    }
    const adverse = parties.filter((p) => p.screening === "adverse_media");
    if (adverse.length) {
      factors.push({
        key: "party_adverse", label: "Owners and controllers", points: 20,
        detail: `Adverse media on ${names(adverse)}`,
      });
    }
    if (parties.some((p) => p.isPep || p.screening === "pep")) pep = true;
    const unverified = parties.filter((p) => !p.verified).length;
    if (unverified) {
      factors.push({
        key: "party_unverified", label: "Owners and controllers", points: 5,
        detail: `${unverified} not yet verified`,
      });
    }
  }

  // A PEP counts once, however many sources report it.
  if (pep && !factors.some((f) => f.key === "screening_pep")) {
    factors.push({ key: "pep", label: "Political exposure", points: PEP_POINTS, detail: "PEP, or a relative or close associate" });
  }

  const raw = factors.reduce((sum, f) => sum + f.points, 0);
  const score = forcedHigh.length ? 100 : Math.min(100, raw);
  const recommendedRating = ratingForScore(score, policy);

  const sofReasons: string[] = [];
  if (policy.sofTriggers.highRating && recommendedRating === "high") sofReasons.push("High risk rating");
  if (policy.sofTriggers.pep && pep) sofReasons.push("Political exposure");
  if (policy.sofTriggers.highRiskJurisdiction && highRiskJurisdiction) sofReasons.push("High-risk country");

  const incomplete = blockers.some((b) => b.code !== "match_under_review");
  return {
    score,
    recommendedRating,
    factors,
    forcedHigh,
    outcome: incomplete ? "incomplete" : onHold ? "on_hold" : "ready",
    blockers,
    sofRequired: sofReasons.length > 0,
    sofReasons,
    pep,
    highRiskJurisdiction,
  };
}

/** Evidence is also needed when a reviewer raises the final rating to High. */
export function sofRequiredFor(ev: CraEvaluation, finalRating: CraRating, policy: CraPolicy = DEFAULT_CRA_POLICY): boolean {
  return ev.sofRequired || (policy.sofTriggers.highRating && finalRating === "high");
}

// ── Decisions ───────────────────────────────────────────────────────────────

export const CRA_REASON_MIN = 10;

export interface DecisionCheck { allowed: boolean; reason?: string }

export function canEditAssessment(role: CraRole | null): boolean {
  return role === "admin" || role === "mlro" || role === "compliance_officer" || role === "analyst";
}

export function canApprove(params: {
  role: CraRole | null;
  recommended: CraRating;
  finalRating: CraRating;
  reason?: string | null;
  evaluation: CraEvaluation;
  sofVerified: boolean;
  policy?: CraPolicy;
}): DecisionCheck {
  const policy = params.policy ?? DEFAULT_CRA_POLICY;
  const { role, recommended, finalRating, evaluation } = params;
  if (!role || !policy.reviewerRoles.includes(role)) {
    return { allowed: false, reason: "Only a compliance officer, MLRO or admin can decide an assessment." };
  }
  if (evaluation.outcome !== "ready") {
    return { allowed: false, reason: evaluation.blockers[0]?.message ?? "The assessment is not complete." };
  }
  const senior = policy.seniorRoles.includes(role);
  if (finalRating === "high" && !senior) {
    return { allowed: false, reason: "A High rating must be approved by the MLRO or an admin." };
  }
  if (finalRating !== recommended) {
    if (ratingRank(finalRating) < ratingRank(recommended) && !senior) {
      return { allowed: false, reason: "Only the MLRO or an admin can lower the recommended rating." };
    }
    if (String(params.reason ?? "").trim().length < CRA_REASON_MIN) {
      return { allowed: false, reason: "Give a reason for changing the recommended rating." };
    }
  }
  if (sofRequiredFor(evaluation, finalRating, policy) && !params.sofVerified) {
    return { allowed: false, reason: "Verified Source of Funds evidence is required before approval." };
  }
  return { allowed: true };
}

export function canRejectOrReturn(role: CraRole | null, reason: string | null | undefined, policy: CraPolicy = DEFAULT_CRA_POLICY): DecisionCheck {
  if (!role || !policy.reviewerRoles.includes(role)) {
    return { allowed: false, reason: "Only a compliance officer, MLRO or admin can decide an assessment." };
  }
  if (String(reason ?? "").trim().length < CRA_REASON_MIN) {
    return { allowed: false, reason: "Give a reason." };
  }
  return { allowed: true };
}
