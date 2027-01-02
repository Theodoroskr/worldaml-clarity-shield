// Customer Risk Assessment: the only writer of cra_assessments. Every action
// re-reads live screening, ownership and evidence, so the browser can never
// supply a score, a rating or a screening result.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "npm:zod@3.23.8";
import {
  canApprove, canEditAssessment, canRejectOrReturn, CRA_QUESTIONS, deriveScreeningState,
  evaluateAssessment, isPepStatus, isRating, nextReviewDate, resolvePolicy, sofRequiredFor, toCountryRisk,
  type CraEvaluation, type CraPolicy, type CraRating, type CraRole,
  type CraSubjectType, type PartyScreening, type RelatedParty, type ScreeningCategory,
  type ScreeningSummary,
} from "../_shared/craScoring.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const uuid = z.string().uuid();
const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    customer_id: uuid.optional(),
    customer: z.object({
      type: z.enum(["individual", "business"]),
      name: z.string().trim().min(2).max(200),
      country: z.string().trim().length(2),
      email: z.string().trim().email().max(255).optional().or(z.literal("")),
    }).optional(),
  }),
  z.object({ action: z.literal("get"), id: uuid }),
  z.object({ action: z.literal("save"), id: uuid, inputs: z.record(z.string().max(60), z.string().max(2000)) }),
  z.object({ action: z.literal("refresh"), id: uuid }),
  z.object({ action: z.literal("submit"), id: uuid }),
  z.object({
    action: z.literal("decide"),
    id: uuid,
    decision: z.enum(["approve", "reject", "return"]),
    final_rating: z.enum(["low", "medium", "high"]).optional(),
    reason: z.string().trim().max(2000).optional(),
  }),
]);

type Admin = ReturnType<typeof createClient>;
const EDITABLE = ["incomplete", "on_hold", "ready"];
const OPEN = [...EDITABLE, "pending_review"];

async function loadPolicy(admin: Admin, orgId: string): Promise<{ id: string | null; policy: CraPolicy }> {
  const { data } = await admin.from("cra_policies")
    .select("id, organisation_id, version, config")
    .eq("is_active", true)
    .or(`organisation_id.eq.${orgId},organisation_id.is.null`)
    .order("version", { ascending: false });
  const rows = (data ?? []) as any[];
  const row = rows.find((r) => r.organisation_id === orgId) ?? rows[0];
  return row ? { id: row.id, policy: resolvePolicy(row.config, row.version) } : { id: null, policy: resolvePolicy(null) };
}

async function loadScreening(admin: Admin, orgId: string, customerId: string, policy: CraPolicy) {
  const { data: subjects } = await admin.from("screening_subjects").select("id")
    .eq("organisation_id", orgId)
    .or(`suite_customer_id.eq.${customerId},customer_reference.eq.${customerId}`);
  const subjectIds = (subjects ?? []).map((s: any) => s.id);
  if (!subjectIds.length) return { summary: deriveScreeningState(null, new Date(), policy), caseId: null as string | null };

  const { data: search } = await admin.from("screening_searches")
    .select("id, subject_id, status, screened_at")
    .eq("organisation_id", orgId).in("subject_id", subjectIds)
    .order("screened_at", { ascending: false }).limit(1).maybeSingle();
  if (!search) return { summary: deriveScreeningState(null, new Date(), policy), caseId: null };

  const { data: caseRow } = await admin.from("screening_cases")
    .select("id, case_reference, status").eq("search_id", (search as any).id).maybeSingle();
  let confirmed: ScreeningCategory[] = [];
  let checkedAt: string = (search as any).screened_at;
  if (caseRow) {
    const { data: matches } = await admin.from("screening_matches")
      .select("categories").eq("case_id", (caseRow as any).id).eq("status", "confirmed");
    confirmed = Array.from(new Set((matches ?? []).flatMap((m: any) => m.categories ?? []))) as ScreeningCategory[];
    // Active ongoing monitoring keeps the result current.
    const { data: mon } = await admin.from("monitoring_subjects").select("last_checked_at")
      .eq("organisation_id", orgId).eq("subject_id", (search as any).subject_id).eq("status", "active").maybeSingle();
    const last = (mon as any)?.last_checked_at as string | null;
    if (last && new Date(last) > new Date(checkedAt)) checkedAt = last;
  }
  const summary = deriveScreeningState({
    searchStatus: (search as any).status,
    caseStatus: (caseRow as any)?.status ?? null,
    caseReference: (caseRow as any)?.case_reference ?? null,
    checkedAt,
    confirmedCategories: confirmed,
  }, new Date(), policy);
  return { summary, caseId: ((caseRow as any)?.id ?? null) as string | null };
}

interface Context {
  policyId: string | null;
  policy: CraPolicy;
  screening: ScreeningSummary;
  screeningCaseId: string | null;
  relatedParties: RelatedParty[];
  sofVerified: boolean;
  evaluation: CraEvaluation;
}

async function buildContext(
  admin: Admin, orgId: string, customer: any, subjectType: CraSubjectType, inputs: Record<string, unknown>,
): Promise<Context> {
  const { id: policyId, policy } = await loadPolicy(admin, orgId);
  const { summary, caseId } = await loadScreening(admin, orgId, customer.id, policy);

  const codes = Array.from(new Set(
    [customer.country, inputs.additional_country]
      .map((c) => String(c ?? "").trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)),
  ));
  const { data: fatf } = codes.length
    ? await admin.from("fatf_country_risk").select("country_code, risk_category").in("country_code", codes)
    : { data: [] as any[] };
  const riskOf = new Map((fatf ?? []).map((r: any) => [String(r.country_code).trim(), toCountryRisk(r.risk_category)]));
  const countries = codes.map((code) => ({ code, risk: riskOf.get(code) ?? null }));

  let relatedParties: RelatedParty[] = [];
  if (subjectType === "business") {
    const { data: ubos } = await admin.from("suite_ubo")
      .select("name, is_pep, sanctions_status, last_screened_at, is_verified").eq("customer_id", customer.id);
    relatedParties = (ubos ?? []).map((u: any) => ({
      name: u.name,
      isPep: !!u.is_pep,
      screening: u.sanctions_status as PartyScreening,
      screenedAt: u.last_screened_at,
      verified: !!u.is_verified,
    }));
  }

  const { data: sof } = await admin.from("suite_sof_declarations").select("id, expires_at")
    .eq("customer_id", customer.id).eq("status", "verified");
  const sofVerified = (sof ?? []).some((d: any) => !d.expires_at || new Date(d.expires_at) > new Date());

  const evaluation = evaluateAssessment({
    subjectType, inputs, countries,
    customerPep: isPepStatus(customer.pep_status),
    screening: summary, relatedParties, policy, now: new Date(),
  });
  return { policyId, policy, screening: summary, screeningCaseId: caseId, relatedParties, sofVerified, evaluation };
}

const evaluationColumns = (ctx: Context) => ({
  screening_case_id: ctx.screeningCaseId,
  screening_state: ctx.screening.state,
  screening_checked_at: ctx.screening.checkedAt,
  score: ctx.evaluation.score,
  recommended_rating: ctx.evaluation.recommendedRating,
  factors: ctx.evaluation.factors,
  blockers: ctx.evaluation.blockers,
  sof_required: ctx.evaluation.sofRequired,
  sof_reasons: ctx.evaluation.sofReasons,
  policy_id: ctx.policyId,
  policy_version: ctx.policy.version,
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in to continue" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "Sign in to continue" }, 401);

  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return json({ error: "Invalid request", fields: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  /** Membership, role and module access for one company, as the signed-in user. */
  const access = async (orgId: string): Promise<{ role: CraRole } | Response> => {
    const { data: member } = await admin.from("suite_org_members").select("role")
      .eq("organization_id", orgId).eq("user_id", user.id).maybeSingle();
    if (!member) return json({ error: "Not found" }, 404);
    const { data: entitled } = await userClient.rpc("cra_org_entitled", { _org: orgId });
    if (entitled !== true) {
      return json({ error: "Risk assessments need the KYC / KYB or Screening module.", code: "module_required" }, 403);
    }
    return { role: (member as any).role as CraRole };
  };

  const audit = (orgId: string, action: string, id: string, details: Record<string, unknown>) =>
    admin.from("suite_audit_log").insert({
      user_id: user.id, organisation_id: orgId, action, entity_type: "risk_assessment", entity_id: id,
      details: { module: "risk_assessment", ...details },
    });

  try {
    // ── create ────────────────────────────────────────────────────────────
    if (body.action === "create") {
      let customer: any = null;
      let orgId: string | null = null;
      if (body.customer_id) {
        const { data } = await admin.from("suite_customers")
          .select("id, organisation_id, name, company_name, type, country, pep_status").eq("id", body.customer_id).maybeSingle();
        if (!data || !(data as any).organisation_id) return json({ error: "Customer not found" }, 404);
        customer = data; orgId = (data as any).organisation_id;
      } else if (body.customer) {
        const { data: m } = await admin.from("suite_org_members").select("organization_id")
          .eq("user_id", user.id).order("created_at", { ascending: true }).limit(1).maybeSingle();
        orgId = (m as any)?.organization_id ?? null;
      } else {
        return json({ error: "Choose a customer or enter a new one" }, 400);
      }
      if (!orgId) return json({ error: "Not found" }, 404);
      const a = await access(orgId);
      if (a instanceof Response) return a;
      if (!canEditAssessment(a.role)) return json({ error: "Your role cannot start a risk assessment." }, 403);

      if (!customer && body.customer) {
        const c = body.customer;
        const { data, error } = await admin.from("suite_customers").insert({
          user_id: user.id, organisation_id: orgId, type: c.type, name: c.name,
          company_name: c.type === "business" ? c.name : null,
          country: c.country.toUpperCase(), email: c.email || null,
        }).select("id, organisation_id, name, company_name, type, country, pep_status").single();
        if (error || !data) return json({ error: "The customer could not be created" }, 500);
        customer = data;
      }

      const { data: open } = await admin.from("cra_assessments").select("id")
        .eq("customer_id", customer.id).in("status", OPEN).limit(1).maybeSingle();
      if (open) return json({ id: (open as any).id, existing: true });

      const subjectType = customer.type as CraSubjectType;
      const ctx = await buildContext(admin, orgId, customer, subjectType, {});
      const { data: row, error } = await admin.from("cra_assessments").insert({
        organisation_id: orgId, customer_id: customer.id, customer_name: customer.name,
        subject_type: subjectType, status: ctx.evaluation.outcome, inputs: {}, created_by: user.id,
        ...evaluationColumns(ctx),
      }).select("id, reference").single();
      if (error || !row) return json({ error: "The assessment could not be created" }, 500);
      await audit(orgId, "Risk assessment started", (row as any).id, { reference: (row as any).reference, customer: customer.name });
      return json({ id: (row as any).id, existing: false });
    }

    // ── everything else works on an existing assessment ───────────────────
    const { data: assessment } = await admin.from("cra_assessments").select("*").eq("id", body.id).maybeSingle();
    if (!assessment) return json({ error: "Not found" }, 404);
    const as = assessment as any;
    const a = await access(as.organisation_id);
    if (a instanceof Response) return a;
    const role = a.role;
    const decided = !OPEN.includes(as.status);

    const { data: customer } = as.customer_id
      ? await admin.from("suite_customers")
        .select("id, organisation_id, user_id, name, company_name, type, country, pep_status, kyc_status, risk_level")
        .eq("id", as.customer_id).maybeSingle()
      : { data: null };

    const respond = async (row: any, ctx: Context | null) => json({
      assessment: row,
      customer: customer ? {
        id: (customer as any).id, name: (customer as any).name, type: (customer as any).type,
        country: (customer as any).country, pep_status: (customer as any).pep_status,
      } : null,
      live: ctx ? {
        screening: ctx.screening, related_parties: ctx.relatedParties, sof_verified: ctx.sofVerified,
        evaluation: ctx.evaluation, policy: ctx.policy,
      } : null,
      role,
      permissions: {
        edit: !decided && EDITABLE.includes(row.status) && canEditAssessment(role),
        review: row.status === "pending_review" && !!ctx && ctx.policy.reviewerRoles.includes(role),
        senior: !!ctx && ctx.policy.seniorRoles.includes(role),
        reassess: row.status === "approved" && canEditAssessment(role) && !!customer,
      },
    });

    if (decided || !customer) {
      if (body.action !== "get") return json({ error: "This assessment can no longer be changed." }, 409);
      return respond(as, null);
    }

    const inputs = body.action === "save" ? cleanInputs(as.subject_type, body.inputs) : (as.inputs ?? {});
    const ctx = await buildContext(admin, as.organisation_id, customer, as.subject_type, inputs);

    /** Persist the fresh evaluation; an open review drops back if it is no longer ready. */
    const persist = async (extra: Record<string, unknown> = {}) => {
      const status = as.status === "pending_review" && ctx.evaluation.outcome === "ready"
        ? "pending_review" : ctx.evaluation.outcome;
      const { data, error } = await admin.from("cra_assessments")
        .update({ status, inputs, ...evaluationColumns(ctx), ...extra }).eq("id", as.id).select("*").single();
      if (error || !data) throw new Error(error?.message ?? "update failed");
      return data as any;
    };

    if (body.action === "get") return respond(await persist(), ctx);

    if (body.action === "save" || body.action === "refresh") {
      if (!canEditAssessment(role)) return json({ error: "Your role cannot edit a risk assessment." }, 403);
      if (body.action === "save" && !EDITABLE.includes(as.status)) {
        return json({ error: "Send the assessment back before changing its answers." }, 409);
      }
      const row = await persist();
      if (body.action === "save") await audit(as.organisation_id, "Risk assessment updated", as.id, { reference: as.reference });
      return respond(row, ctx);
    }

    if (body.action === "submit") {
      if (!canEditAssessment(role)) return json({ error: "Your role cannot submit a risk assessment." }, 403);
      if (!EDITABLE.includes(as.status)) return json({ error: "This assessment is already under review." }, 409);
      if (ctx.evaluation.outcome !== "ready") {
        await persist();
        return json({ error: ctx.evaluation.blockers[0]?.message ?? "The assessment is not complete." }, 409);
      }
      const row = await persist({ status: "pending_review", submitted_by: user.id, submitted_at: new Date().toISOString() });
      await audit(as.organisation_id, "Risk assessment submitted for review", as.id, {
        reference: as.reference, recommended_rating: ctx.evaluation.recommendedRating, score: ctx.evaluation.score,
      });
      return respond(row, ctx);
    }

    // ── decide ────────────────────────────────────────────────────────────
    if (as.status !== "pending_review") return json({ error: "Submit the assessment for review first." }, 409);
    const reason = body.reason?.trim() || null;

    if (body.decision === "return") {
      const check = canRejectOrReturn(role, reason, ctx.policy);
      if (!check.allowed) return json({ error: check.reason }, 403);
      const { data, error } = await admin.from("cra_assessments")
        .update({ status: ctx.evaluation.outcome, ...evaluationColumns(ctx), decision_note: reason, submitted_by: null, submitted_at: null })
        .eq("id", as.id).select("*").single();
      if (error || !data) throw new Error(error?.message ?? "update failed");
      await audit(as.organisation_id, "Risk assessment sent back", as.id, { reference: as.reference, reason });
      return respond(data, ctx);
    }

    const snapshot = (finalRating: CraRating | null) => ({
      customer: {
        name: (customer as any).name, type: (customer as any).type, country: (customer as any).country,
        pep_status: (customer as any).pep_status, kyc_status: (customer as any).kyc_status,
      },
      inputs,
      evaluation: ctx.evaluation,
      screening: ctx.screening,
      related_parties: ctx.relatedParties,
      source_of_funds: { required: finalRating ? sofRequiredFor(ctx.evaluation, finalRating, ctx.policy) : ctx.evaluation.sofRequired, verified: ctx.sofVerified },
      policy: ctx.policy,
      decided_by_role: role,
    });

    if (body.decision === "reject") {
      const check = canRejectOrReturn(role, reason, ctx.policy);
      if (!check.allowed) return json({ error: check.reason }, 403);
      const { data, error } = await admin.from("cra_assessments").update({
        status: "rejected", ...evaluationColumns(ctx), decision_note: reason, snapshot: snapshot(null),
        decided_by: user.id, decided_at: new Date().toISOString(),
      }).eq("id", as.id).select("*").single();
      if (error || !data) throw new Error(error?.message ?? "update failed");
      await audit(as.organisation_id, "Risk assessment rejected", as.id, { reference: as.reference, reason });
      return respond(data, null);
    }

    // approve
    const recommended = ctx.evaluation.recommendedRating;
    const finalRating: CraRating = isRating(body.final_rating) ? body.final_rating : recommended;
    const check = canApprove({
      role, recommended, finalRating, reason, evaluation: ctx.evaluation, sofVerified: ctx.sofVerified, policy: ctx.policy,
    });
    if (!check.allowed) {
      if (ctx.evaluation.outcome !== "ready") await persist();
      return json({ error: check.reason }, ctx.evaluation.outcome === "ready" ? 403 : 409);
    }
    const now = new Date();
    const reviewDate = nextReviewDate(finalRating, now, ctx.policy);
    const overridden = finalRating !== recommended;

    const { data: approved, error: approveErr } = await admin.from("cra_assessments").update({
      status: "approved", ...evaluationColumns(ctx), final_rating: finalRating,
      override_reason: overridden ? reason : null, decision_note: overridden ? null : reason,
      snapshot: snapshot(finalRating), decided_by: user.id, decided_at: now.toISOString(),
      next_review_date: reviewDate, needs_reassessment: false, reassessment_reason: null,
    }).eq("id", as.id).eq("status", "pending_review").select("*").single();
    if (approveErr || !approved) throw new Error(approveErr?.message ?? "approve failed");

    // The approved rating becomes the customer's rating and sets the next review.
    await admin.from("cra_assessments").update({ status: "superseded" })
      .eq("customer_id", as.customer_id).eq("status", "approved").neq("id", as.id);
    await admin.from("suite_customers").update({ risk_level: finalRating }).eq("id", as.customer_id);
    const review = {
      risk_level_at_scheduling: finalRating,
      cadence_months: ctx.policy.cadenceMonths[finalRating],
      scheduled_for: reviewDate,
    };
    const { data: openReview } = await admin.from("suite_periodic_reviews").select("id")
      .eq("customer_id", as.customer_id).in("status", ["scheduled", "overdue"]).eq("auto_generated", true)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (openReview) {
      await admin.from("suite_periodic_reviews").update({ ...review, status: "scheduled" }).eq("id", (openReview as any).id);
    } else {
      await admin.from("suite_periodic_reviews").insert({
        ...review, customer_id: as.customer_id, organisation_id: as.organisation_id,
        user_id: (customer as any).user_id, auto_generated: true,
      });
    }
    await audit(as.organisation_id, overridden ? "Risk assessment approved with override" : "Risk assessment approved", as.id, {
      reference: as.reference, recommended_rating: recommended, final_rating: finalRating,
      score: ctx.evaluation.score, override_reason: overridden ? reason : null, next_review_date: reviewDate,
    });
    return respond(approved, null);
  } catch (e) {
    console.error("cra-assess failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});

/** Keep only known answers with known values, plus the two free-text fields. */
function cleanInputs(subjectType: CraSubjectType, inputs: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const q of CRA_QUESTIONS[subjectType]) {
    const v = inputs[q.id];
    if (q.options.some((o) => o.value === v)) out[q.id] = v;
  }
  const purpose = String(inputs.purpose ?? "").trim();
  if (purpose) out.purpose = purpose.slice(0, 2000);
  const extra = String(inputs.additional_country ?? "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(extra)) out.additional_country = extra;
  return out;
}
