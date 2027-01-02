import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrganisation } from "@/hooks/useOrganisation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, Loader2, Plus } from "lucide-react";
import {
  CRA_LIST_KEY, CRA_RATING_CLASS, CRA_RATING_LABEL, CRA_STATUS_CLASS, CRA_STATUS_LABEL,
  type CraAssessment, type CraStatus,
} from "@/lib/suite/cra";

const PAGE = 50;
const FILTERS: { value: string; label: string }[] = [
  { value: "all", label: "All statuses" },
  ...(Object.keys(CRA_STATUS_LABEL) as CraStatus[]).map((s) => ({ value: s, label: CRA_STATUS_LABEL[s] })),
  { value: "reassess", label: "Needs reassessment" },
];

type Row = Pick<CraAssessment,
  "id" | "reference" | "customer_name" | "subject_type" | "status" | "recommended_rating" |
  "final_rating" | "needs_reassessment" | "next_review_date" | "updated_at">;

export default function SuiteRiskAssessments() {
  const { orgId, canEdit, isLoading: orgLoading } = useOrganisation();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "all";
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);

  const q = useQuery({
    queryKey: [...CRA_LIST_KEY, orgId, status, page],
    enabled: !!orgId,
    queryFn: async () => {
      let query = supabase.from("cra_assessments")
        .select("id, reference, customer_name, subject_type, status, recommended_rating, final_rating, needs_reassessment, next_review_date, updated_at", { count: "exact" })
        .eq("organisation_id", orgId!)
        .order("updated_at", { ascending: false }).order("id")
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (status === "reassess") query = query.eq("needs_reassessment", true).eq("status", "approved");
      else if (status !== "all") query = query.eq("status", status);
      const { data, error, count } = await query;
      if (error) throw error;
      return { rows: (data ?? []) as unknown as Row[], count: count ?? 0 };
    },
  });

  const setParam = (key: string, value: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === null) next.delete(key); else next.set(key, value);
      if (key !== "page") next.delete("page");
      return next;
    });

  const rows = q.data?.rows ?? [];
  const total = q.data?.count ?? 0;

  return (
    <div className="p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground">Customer Risk Assessments</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Rate each customer Low, Medium or High from their profile and screening result, then approve the rating.
          </p>
        </div>
        {canEdit && (
          <Button asChild>
            <Link to="/suite/risk-assessments/new"><Plus className="w-4 h-4 mr-1.5" />New assessment</Link>
          </Button>
        )}
      </div>

      <div className="w-full sm:w-64">
        <Select value={status} onValueChange={(v) => setParam("status", v === "all" ? null : v)}>
          <SelectTrigger aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            {FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <Card className="overflow-hidden">
        {orgLoading || q.isLoading ? (
          <div className="flex items-center justify-center p-10 text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin mr-2" />Loading…
          </div>
        ) : q.isError ? (
          <p className="p-6 text-sm text-destructive">The assessments could not be loaded. Please refresh the page.</p>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-foreground">No assessments yet</p>
            <p className="text-sm text-muted-foreground">
              {status === "all" ? "Start one for an existing customer or a new one." : "Nothing matches this filter."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="text-left font-medium p-3">Reference</th>
                  <th className="text-left font-medium p-3">Customer</th>
                  <th className="text-left font-medium p-3">Status</th>
                  <th className="text-left font-medium p-3">Rating</th>
                  <th className="text-left font-medium p-3">Next review</th>
                  <th className="text-left font-medium p-3">Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const rating = r.final_rating ?? r.recommended_rating;
                  return (
                    <tr key={r.id} className="border-t border-border hover:bg-muted/30">
                      <td className="p-3 font-mono text-xs">
                        <Link to={`/suite/risk-assessments/${r.id}`} className="text-primary hover:underline">{r.reference}</Link>
                      </td>
                      <td className="p-3">
                        <div className="font-medium text-foreground">{r.customer_name}</div>
                        <div className="text-xs text-muted-foreground">{r.subject_type === "business" ? "Company" : "Individual"}</div>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className={CRA_STATUS_CLASS[r.status]}>{CRA_STATUS_LABEL[r.status]}</Badge>
                          {r.needs_reassessment && r.status === "approved" && (
                            <Badge variant="outline" className="bg-orange-500/15 text-orange-600 border-orange-500/30">
                              <AlertTriangle className="w-3 h-3 mr-1" />Reassess
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        {rating && ["approved", "superseded", "ready", "pending_review"].includes(r.status) ? (
                          <Badge variant="outline" className={CRA_RATING_CLASS[rating]}>
                            {CRA_RATING_LABEL[rating]}{r.final_rating ? "" : " (recommended)"}
                          </Badge>
                        ) : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="p-3 text-muted-foreground">{r.status === "approved" && r.next_review_date ? r.next_review_date : "—"}</td>
                      <td className="p-3 text-muted-foreground">{new Date(r.updated_at).toLocaleDateString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {total > PAGE && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {total}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setParam("page", String(page - 1))}>Previous</Button>
            <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= total} onClick={() => setParam("page", String(page + 1))}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
