import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { handoffToScreening } from "@/lib/suite/screeningHandoff";
import { useSuiteModules } from "@/hooks/useSuiteModules";
import {
  callCra, CRA_LIST_KEY, CRA_QUESTIONS, CRA_RATING_CLASS, CRA_RATING_LABEL, CRA_REASON_MIN,
  CRA_STATUS_CLASS, CRA_STATUS_LABEL, craDetailKey, ratingRank, SCREENING_STATE_LABEL,
  type CraDetail, type CraRating,
} from "@/lib/suite/cra";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RATINGS: CraRating[] = ["low", "medium", "high"];

export default function SuiteRiskAssessmentDetail() {
  const { id = "" } = useParams();
  const validId = UUID.test(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const modules = useSuiteModules();

  const q = useQuery({
    queryKey: craDetailKey(id),
    enabled: validId,
    retry: false,
    queryFn: () => callCra<CraDetail>({ action: "get", id }),
  });

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [finalRating, setFinalRating] = useState<CraRating | "">("");
  const [reason, setReason] = useState("");
  const saved = q.data?.assessment.inputs;
  useEffect(() => { if (saved) setAnswers(saved); }, [saved]);

  const apply = (detail: CraDetail) => {
    queryClient.setQueryData(craDetailKey(id), detail);
    queryClient.invalidateQueries({ queryKey: CRA_LIST_KEY });
  };
  const fail = (title: string) => (e: Error) => {
    toast({ title, description: e.message, variant: "destructive" });
    queryClient.invalidateQueries({ queryKey: craDetailKey(id) });
  };

  const save = useMutation({
    mutationFn: () => callCra<CraDetail>({ action: "save", id, inputs: answers }),
    onSuccess: (d) => { apply(d); toast({ title: "Answers saved" }); },
    onError: fail("Could not save"),
  });
  const refresh = useMutation({
    mutationFn: () => callCra<CraDetail>({ action: "refresh", id }),
    onSuccess: (d) => { apply(d); toast({ title: "Screening result refreshed" }); },
    onError: fail("Could not refresh"),
  });
  const submit = useMutation({
    mutationFn: async () => {
      await callCra<CraDetail>({ action: "save", id, inputs: answers });
      return callCra<CraDetail>({ action: "submit", id });
    },
    onSuccess: (d) => { apply(d); toast({ title: "Sent for review" }); },
    onError: fail("Could not submit"),
  });
  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject" | "return") =>
      callCra<CraDetail>({
        action: "decide", id, decision,
        final_rating: decision === "approve" && finalRating ? finalRating : undefined,
        reason: reason.trim() || undefined,
      }),
    onSuccess: (d) => { apply(d); setReason(""); setFinalRating(""); toast({ title: "Decision recorded" }); },
    onError: fail("Decision not recorded"),
  });
  const reassess = useMutation({
    mutationFn: () => callCra<{ id: string }>({ action: "create", customer_id: q.data!.assessment.customer_id! }),
    onSuccess: (r) => { queryClient.invalidateQueries({ queryKey: CRA_LIST_KEY }); navigate(`/suite/risk-assessments/${r.id}`); },
    onError: fail("Could not start the reassessment"),
  });

  if (!validId || (q.isError && !q.data)) {
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-foreground font-medium">Assessment not found</p>
        <p className="text-sm text-muted-foreground">{q.error instanceof Error && validId ? q.error.message : "This link is not valid."}</p>
        <Button asChild variant="outline" size="sm"><Link to="/suite/risk-assessments">All assessments</Link></Button>
      </div>
    );
  }
  if (q.isLoading || !q.data) {
    return <div className="flex items-center justify-center p-10 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin mr-2" />Loading…</div>;
  }

  const { assessment: a, customer, live, permissions } = q.data;
  const decided = ["approved", "rejected", "superseded"].includes(a.status);
  const snap = a.snapshot ?? {};
  const screening = live?.screening ?? snap.screening ?? null;
  const parties = (live?.related_parties ?? snap.related_parties ?? []) as NonNullable<CraDetail["live"]>["related_parties"];
  const sofVerified = live?.sof_verified ?? snap.source_of_funds?.verified ?? false;
  const recommended = a.recommended_rating;
  const questions = CRA_QUESTIONS[a.subject_type];
  const busy = save.isPending || submit.isPending || decide.isPending || refresh.isPending;
  const chosen: CraRating | null = finalRating || recommended;
  const overriding = !!recommended && !!chosen && chosen !== recommended;
  const lowering = overriding && ratingRank(chosen!) < ratingRank(recommended!);
  const needsSenior = chosen === "high" || lowering;
  const sofNeeded = a.sof_required || chosen === "high";
  const approveBlock =
    needsSenior && !permissions.senior ? "A High rating or a lower rating than recommended needs the MLRO or an admin."
    : overriding && reason.trim().length < CRA_REASON_MIN ? "Give a reason for changing the recommended rating."
    : sofNeeded && !sofVerified ? "Verified Source of Funds evidence is required before approval."
    : null;

  return (
    <div className="p-4 md:p-6 space-y-5">
      <Link to="/suite/risk-assessments" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4 mr-1" />All assessments
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-mono text-muted-foreground">{a.reference}</p>
          <h1 className="text-xl font-bold text-foreground break-words">{a.customer_name}</h1>
          <p className="text-sm text-muted-foreground">
            {a.subject_type === "business" ? "Company" : "Individual"}{customer?.country ? ` · ${customer.country}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={CRA_STATUS_CLASS[a.status]}>{CRA_STATUS_LABEL[a.status]}</Badge>
          {a.final_rating && (
            <Badge variant="outline" className={CRA_RATING_CLASS[a.final_rating]}>{CRA_RATING_LABEL[a.final_rating]} risk</Badge>
          )}
        </div>
      </div>

      {a.needs_reassessment && a.status === "approved" && (
        <Card className="p-4 border-orange-500/40 bg-orange-500/5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2 text-sm">
            <AlertTriangle className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium text-foreground">This customer needs reassessment</p>
              <p className="text-muted-foreground">{a.reassessment_reason ?? "Something changed after approval."}</p>
            </div>
          </div>
          {permissions.reassess && (
            <Button size="sm" disabled={reassess.isPending} onClick={() => reassess.mutate()}>Start reassessment</Button>
          )}
        </Card>
      )}

      <div className="grid lg:grid-cols-5 gap-5">
        {/* Questionnaire */}
        <Card className="p-5 space-y-4 lg:col-span-3">
          <h2 className="text-sm font-semibold text-foreground">Customer profile</h2>
          {questions.map((question) => (
            <div key={question.id} className="space-y-1.5">
              <Label>{question.label}</Label>
              <Select
                value={answers[question.id] ?? ""}
                disabled={!permissions.edit}
                onValueChange={(v) => setAnswers((prev) => ({ ...prev, [question.id]: v }))}
              >
                <SelectTrigger aria-label={question.label}><SelectValue placeholder="Choose an answer" /></SelectTrigger>
                <SelectContent>
                  {question.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ))}
          <div className="space-y-1.5">
            <Label htmlFor="cra-additional-country">Other linked country (optional)</Label>
            <Input id="cra-additional-country" className="max-w-[12rem]" placeholder="e.g. AE" maxLength={2}
              disabled={!permissions.edit} value={answers.additional_country ?? ""}
              onChange={(e) => setAnswers((prev) => ({ ...prev, additional_country: e.target.value.toUpperCase() }))} />
            <p className="text-xs text-muted-foreground">Nationality, or a main country of operations, if different.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cra-purpose">Purpose of the relationship</Label>
            <Textarea id="cra-purpose" rows={3} maxLength={2000} disabled={!permissions.edit}
              value={answers.purpose ?? ""} onChange={(e) => setAnswers((prev) => ({ ...prev, purpose: e.target.value }))} />
          </div>
          {permissions.edit && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="outline" disabled={busy} onClick={() => save.mutate()}>
                {save.isPending && <Loader2 className="w-4 h-4 animate-spin mr-2" />}Save answers
              </Button>
              <Button disabled={busy} onClick={() => submit.mutate()}>
                {submit.isPending && <Loader2 className="w-4 h-4 animate-spin mr-2" />}Submit for review
              </Button>
            </div>
          )}
        </Card>

        <div className="space-y-5 lg:col-span-2">
          {/* Result */}
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">{decided ? "Rating" : "Recommended rating"}</h2>
            <div className="flex items-center gap-3">
              <span className="text-3xl font-bold text-foreground">{a.score}</span>
              <span className="text-xs text-muted-foreground">out of 100</span>
              {recommended && (
                <Badge variant="outline" className={CRA_RATING_CLASS[recommended]}>{CRA_RATING_LABEL[recommended]}</Badge>
              )}
            </div>
            {a.status === "incomplete" && (
              <p className="text-xs text-muted-foreground">Provisional: the rating is final only once everything below is complete.</p>
            )}
            {a.factors.length === 0 ? (
              <p className="text-sm text-muted-foreground">No risk factors identified so far.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {a.factors.map((f) => (
                  <li key={f.key} className="flex justify-between gap-3">
                    <span className="min-w-0"><span className="text-foreground">{f.label}</span>
                      <span className="text-muted-foreground"> — {f.detail}</span></span>
                    <span className="font-medium text-foreground shrink-0">+{f.points}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">Low 0–39 · Medium 40–69 · High 70–100 · rules version {a.policy_version}</p>
          </Card>

          {/* Screening */}
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Screening</h2>
            <p className="text-sm text-foreground">{SCREENING_STATE_LABEL[a.screening_state]}</p>
            {screening?.checkedAt && (
              <p className="text-xs text-muted-foreground">
                Last checked {new Date(screening.checkedAt).toLocaleDateString()}
                {screening.caseReference ? ` · case ${screening.caseReference}` : ""}
              </p>
            )}
            {!decided && customer && (
              <div className="flex flex-wrap gap-2">
                {modules.canUse("screening") ? (
                  <Button size="sm" variant="outline" onClick={() => handoffToScreening(customer.id, customer.name, navigate)}>
                    {a.screening_state === "potential_match_under_review" ? "Open Screening" : "Run screening"}
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">Screening is not switched on for your account. Ask your Suite admin.</p>
                )}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => refresh.mutate()}>
                  <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${refresh.isPending ? "animate-spin" : ""}`} />Refresh result
                </Button>
              </div>
            )}
          </Card>

          {a.subject_type === "business" && (
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">Owners and controllers</h2>
              {parties.length === 0 ? (
                <p className="text-sm text-muted-foreground">None recorded yet.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {parties.map((p, i) => (
                    <li key={`${p.name}-${i}`} className="flex justify-between gap-3">
                      <span className="text-foreground truncate">{p.name}</span>
                      <span className="text-muted-foreground shrink-0 capitalize">{p.screening.replace(/_/g, " ")}</span>
                    </li>
                  ))}
                </ul>
              )}
              {!decided && customer && modules.canOpen("/suite/ubo") && (
                <Button asChild size="sm" variant="outline"><Link to={`/suite/ubo/${customer.id}`}>Manage ownership</Link></Button>
              )}
            </Card>
          )}

          {/* Requirements */}
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Before approval</h2>
            {a.blockers.length === 0 && !a.sof_required ? (
              <p className="text-sm text-muted-foreground flex items-center"><CheckCircle2 className="w-4 h-4 text-emerald-600 mr-1.5" />Nothing outstanding.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {a.blockers.map((b, i) => (
                  <li key={`${b.code}-${i}`} className="flex gap-2">
                    <AlertTriangle className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" /><span className="text-foreground">{b.message}</span>
                  </li>
                ))}
                {a.sof_required && (
                  <li className="flex gap-2">
                    {sofVerified
                      ? <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                      : <AlertTriangle className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" />}
                    <span className="text-foreground">
                      Source of Funds evidence {sofVerified ? "verified" : "required"} ({a.sof_reasons.join(", ")}).{" "}
                      {!sofVerified && !decided && modules.canOpen("/suite/source-of-funds") && <Link to="/suite/source-of-funds" className="text-primary hover:underline">Open Source of Funds</Link>}
                    </span>
                  </li>
                )}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* Review */}
      {a.status === "pending_review" && permissions.review && recommended && (
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-semibold text-foreground flex items-center"><ShieldCheck className="w-4 h-4 mr-1.5" />Reviewer decision</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Final rating</Label>
              <Select value={chosen ?? ""} onValueChange={(v) => setFinalRating(v as CraRating)}>
                <SelectTrigger aria-label="Final rating"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RATINGS.map((r) => (
                    <SelectItem key={r} value={r}>{CRA_RATING_LABEL[r]}{r === recommended ? " (recommended)" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cra-reason">Reason{overriding ? " (required to change the rating)" : " (required to reject or send back)"}</Label>
              <Textarea id="cra-reason" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>
          {approveBlock && <p className="text-sm text-orange-600">{approveBlock}</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !!approveBlock} onClick={() => decide.mutate("approve")}>
              {overriding ? `Approve as ${CRA_RATING_LABEL[chosen!]}` : "Approve recommended rating"}
            </Button>
            <Button variant="outline" disabled={busy || reason.trim().length < CRA_REASON_MIN} onClick={() => decide.mutate("return")}>Send back</Button>
            <Button variant="destructive" disabled={busy || reason.trim().length < CRA_REASON_MIN} onClick={() => decide.mutate("reject")}>Reject</Button>
          </div>
        </Card>
      )}
      {a.status === "pending_review" && !permissions.review && (
        <Card className="p-4 text-sm text-muted-foreground">Waiting for a compliance officer, MLRO or admin to decide.</Card>
      )}
      {!decided && a.decision_note && a.status !== "pending_review" && (
        <Card className="p-4 text-sm"><span className="font-medium text-foreground">Sent back: </span><span className="text-muted-foreground">{a.decision_note}</span></Card>
      )}

      {decided && (
        <Card className="p-5 space-y-2 text-sm">
          <h2 className="text-sm font-semibold text-foreground">Decision record</h2>
          <p className="text-muted-foreground">
            {CRA_STATUS_LABEL[a.status === "superseded" ? "approved" : a.status]}
            {a.decided_at ? ` on ${new Date(a.decided_at).toLocaleDateString()}` : ""}
            {a.status === "superseded" ? " · later replaced by a newer assessment" : ""}
          </p>
          {a.final_rating && recommended && a.final_rating !== recommended && (
            <p className="text-foreground">Recommended {CRA_RATING_LABEL[recommended]}, approved as {CRA_RATING_LABEL[a.final_rating]}: {a.override_reason}</p>
          )}
          {a.decision_note && <p className="text-foreground">Note: {a.decision_note}</p>}
          {a.status === "approved" && a.next_review_date && <p className="text-foreground">Next review due {a.next_review_date}</p>}
          <p className="text-xs text-muted-foreground">This record is locked and cannot be changed.</p>
          {permissions.reassess && !a.needs_reassessment && (
            <Button size="sm" variant="outline" disabled={reassess.isPending} onClick={() => reassess.mutate()}>Start reassessment</Button>
          )}
        </Card>
      )}
    </div>
  );
}
