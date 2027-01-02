export const SENIOR_ROLES = ["mlro", "compliance_officer", "admin"];

/** A match that already carries a final outcome. */
export const DECIDED_STATUSES = ["confirmed", "false_positive"];

/**
 * A confirmed or cleared match keeps its outcome until someone explicitly
 * reopens it; it is never flipped straight to another decision.
 */
export const needsReopenFirst = (matchStatus: string, decision: string) =>
  DECIDED_STATUSES.includes(matchStatus) && decision !== "reopen" && decision !== "add_to_monitoring";

export const isSeniorRole = (role: unknown) => SENIOR_ROLES.includes(String(role ?? ""));

/**
 * An escalated match is closed only by a senior reviewer. This does not depend
 * on the Four-Eyes add-on still being active: a lapsed module must never let a
 * junior member clear a match that is waiting for senior sign-off.
 */
export const canDecideOnMatch = (
  matchStatus: string,
  decision: string,
  role: unknown,
) => matchStatus !== "escalated" || decision === "escalate" || isSeniorRole(role);
