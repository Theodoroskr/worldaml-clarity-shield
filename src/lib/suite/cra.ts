// Customer Risk Assessment: client types, labels and the server call.
import { supabase } from "@/integrations/supabase/client";
import type {
  CraBlocker, CraEvaluation, CraFactor, CraPolicy, CraRating, CraRole, CraStatus,
  CraSubjectType, RelatedParty, ScreeningState, ScreeningSummary,
} from "../../../supabase/functions/_shared/craScoring";

export {
  CRA_QUESTIONS, CRA_PURPOSE_MIN, CRA_REASON_MIN, DEFAULT_CRA_POLICY, ratingRank,
} from "../../../supabase/functions/_shared/craScoring";
export type {
  CraBlocker, CraEvaluation, CraFactor, CraPolicy, CraRating, CraRole, CraStatus,
  CraSubjectType, RelatedParty, ScreeningState, ScreeningSummary,
};

export interface CraAssessment {
  id: string;
  organisation_id: string;
  reference: string;
  customer_id: string | null;
  customer_name: string;
  subject_type: CraSubjectType;
  status: CraStatus;
  inputs: Record<string, string>;
  screening_state: ScreeningState;
  screening_checked_at: string | null;
  score: number;
  recommended_rating: CraRating | null;
  final_rating: CraRating | null;
  factors: CraFactor[];
  blockers: CraBlocker[];
  sof_required: boolean;
  sof_reasons: string[];
  policy_version: number;
  override_reason: string | null;
  decision_note: string | null;
  snapshot: Record<string, any> | null;
  needs_reassessment: boolean;
  reassessment_reason: string | null;
  next_review_date: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CraDetail {
  assessment: CraAssessment;
  customer: { id: string; name: string; type: CraSubjectType; country: string | null; pep_status: string | null } | null;
  live: {
    screening: ScreeningSummary;
    related_parties: RelatedParty[];
    sof_verified: boolean;
    evaluation: CraEvaluation;
    policy: CraPolicy;
  } | null;
  role: CraRole;
  permissions: { edit: boolean; review: boolean; senior: boolean; reassess: boolean };
}

export const CRA_STATUS_LABEL: Record<CraStatus, string> = {
  incomplete: "Incomplete",
  on_hold: "On hold",
  ready: "Ready to submit",
  pending_review: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
  superseded: "Replaced",
};

export const CRA_STATUS_CLASS: Record<CraStatus, string> = {
  incomplete: "bg-muted text-muted-foreground border-border",
  on_hold: "bg-orange-500/15 text-orange-600 border-orange-500/30",
  ready: "bg-blue-500/15 text-blue-600 border-blue-500/30",
  pending_review: "bg-blue-500/15 text-blue-600 border-blue-500/30",
  approved: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  rejected: "bg-red-500/15 text-red-600 border-red-500/30",
  superseded: "bg-muted text-muted-foreground border-border",
};

export const CRA_RATING_LABEL: Record<CraRating, string> = { low: "Low", medium: "Medium", high: "High" };
export const CRA_RATING_CLASS: Record<CraRating, string> = {
  low: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  medium: "bg-orange-500/15 text-orange-600 border-orange-500/30",
  high: "bg-red-500/15 text-red-600 border-red-500/30",
};

export const SCREENING_STATE_LABEL: Record<ScreeningState, string> = {
  not_screened: "Not screened",
  screening_failed: "Screening failed",
  stale: "Screening out of date",
  no_matches_returned: "No matches returned",
  matches_cleared: "Matches reviewed and cleared",
  potential_match_under_review: "Potential match under review",
  match_confirmed: "Match confirmed",
};

export const CRA_LIST_KEY = ["cra-assessments"] as const;
export const craDetailKey = (id: string) => ["cra-assessment", id] as const;

type CraAction =
  | { action: "create"; customer_id?: string; customer?: { type: CraSubjectType; name: string; country: string; email?: string } }
  | { action: "get" | "refresh" | "submit"; id: string }
  | { action: "save"; id: string; inputs: Record<string, string> }
  | { action: "decide"; id: string; decision: "approve" | "reject" | "return"; final_rating?: CraRating; reason?: string };

/** Calls the assessment service and surfaces its own message on failure. */
export async function callCra<T>(body: CraAction): Promise<T> {
  const { data, error } = await supabase.functions.invoke("cra-assess", { body });
  if (error) {
    let message = "Something went wrong. Please try again.";
    try {
      const payload = await (error as any).context?.json?.();
      if (payload?.error) message = payload.error;
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return data as T;
}
