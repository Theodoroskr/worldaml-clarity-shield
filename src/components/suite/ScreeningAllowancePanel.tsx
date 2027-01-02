// Settings > Modules — what the company's Screening plan includes, how much is
// used, and extra packs its admin can buy without contacting sales.
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  canBuyExtras, confirmExtraPackPayment, extraExpiry, fetchScreeningAllowance,
  formatPackPrice, startExtraPackCheckout, type ScreeningAllowance,
} from "@/lib/suite/screeningExtras";

const fmtDate = (v: string | null) =>
  v ? new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";

function UsageRow({ label, used, limit, extra }: { label: string; used: number; limit: number | null; extra: number }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">
          {limit == null ? `${used.toLocaleString()} used · unlimited` : `${used.toLocaleString()} of ${limit.toLocaleString()} used`}
          {extra > 0 && limit != null && (
            <span className="ml-2 text-xs">({(limit - extra).toLocaleString()} in plan + {extra.toLocaleString()} extra)</span>
          )}
        </span>
      </div>
      {limit != null && <Progress value={pct} className="h-2" aria-label={`${label} used`} />}
    </div>
  );
}

export default function ScreeningAllowancePanel({ orgId, isAdmin }: { orgId: string | null; isAdmin: boolean }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [buying, setBuying] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const handled = useRef<string | null>(null);
  const queryKey = ["screening-allowance", orgId];

  const { data, isLoading, isError } = useQuery<ScreeningAllowance>({
    queryKey,
    queryFn: () => fetchScreeningAllowance(orgId!),
    enabled: !!orgId,
  });

  // Returning from the payment page: confirm with the server before anything is shown as added.
  const outcome = params.get("extras");
  const sessionId = params.get("session_id");
  useEffect(() => {
    if (!outcome) return;
    const marker = `${outcome}:${sessionId ?? ""}`;
    if (handled.current === marker) return;
    handled.current = marker;
    const clear = () => setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("extras");
      next.delete("session_id");
      return next;
    }, { replace: true });

    if (outcome === "cancelled") {
      toast.info("Payment cancelled — nothing was charged.");
      clear();
      return;
    }
    if (outcome === "success" && sessionId) {
      setConfirming(true);
      confirmExtraPackPayment(sessionId)
        .then((r) => {
          toast.success(`${r.quantity.toLocaleString()} extra ${r.kind === "searches" ? "searches" : "monitored entities"} added to your allowance.`);
          void qc.invalidateQueries({ queryKey: ["screening-allowance"] });
        })
        .catch((e: Error) => toast.error(e.message))
        .finally(() => { setConfirming(false); clear(); });
    }
  }, [outcome, sessionId, qc, setParams]);

  if (!orgId || isLoading) return null;
  if (isError || !data) {
    return <p className="mb-6 text-sm text-destructive">Could not load your Screening allowance. Refresh the page to try again.</p>;
  }
  if (!data.hasAccess || data.plan === "admin") return null;

  const eligible = canBuyExtras({ status: data.status, plan: data.plan, current_period_end: data.currentPeriodEnd });
  const validUntil = fmtDate(extraExpiry(data.currentPeriodEnd));
  const packs = data.packs.filter((p) => (p.kind === "searches" ? data.searchLimit : data.monitorLimit) != null);

  const buy = async (key: string) => {
    setBuying(key);
    try {
      const { url } = await startExtraPackCheckout(key);
      window.location.assign(url);
    } catch (e) {
      toast.error((e as Error).message);
      setBuying(null);
    }
  };

  return (
    <section className="mb-8 max-w-3xl space-y-5" aria-labelledby="screening-allowance-heading">
      <div className="rounded-lg border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="screening-allowance-heading" className="text-base font-semibold">Screening allowance</h2>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" className="capitalize">{(data.plan ?? "plan").replace(/_/g, " ")}</Badge>
            {data.currentPeriodEnd && <span>Plan year ends {fmtDate(data.currentPeriodEnd)}</span>}
          </div>
        </div>
        <UsageRow label="Screening searches this plan year" used={data.searchesUsed} limit={data.searchLimit} extra={data.extraSearches} />
        <UsageRow label="Monitored entities" used={data.monitorsUsed} limit={data.monitorLimit} extra={data.extraMonitoring} />
        {confirming && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Confirming your payment…
          </p>
        )}
      </div>

      {packs.length > 0 && (
        <div className="rounded-lg border bg-card p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold">Need more? Add an extra pack</h3>
            <p className="text-sm text-muted-foreground mt-1">
              {eligible
                ? `One-off card payment. Added straight away and valid until ${validUntil}.`
                : "Extra packs top up an active paid plan."}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {packs.map((p) => (
              <div key={p.key} className="flex flex-col justify-between gap-3 rounded-md border p-4">
                <div>
                  <div className="text-sm font-medium break-words">{p.label}</div>
                  <div className="mt-1 text-xl font-semibold">{formatPackPrice(p.price_cents, p.currency)}</div>
                </div>
                {eligible && isAdmin && (
                  <Button size="sm" variant="accent" disabled={buying !== null || confirming} onClick={() => buy(p.key)}>
                    {buying === p.key
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : <><PlusCircle className="mr-1.5 h-4 w-4" /> Buy pack</>}
                  </Button>
                )}
              </div>
            ))}
          </div>
          {!eligible && (
            <Button asChild size="sm" variant="outline">
              <Link to="/screening-monitoring/pricing">Choose a plan</Link>
            </Button>
          )}
          {eligible && !isAdmin && (
            <p className="text-sm text-muted-foreground">Ask your organisation's administrator to buy an extra pack.</p>
          )}
        </div>
      )}

      {data.extras.length > 0 && (
        <div className="rounded-lg border bg-card p-5">
          <h3 className="text-sm font-semibold mb-3">Your extra allowances</h3>
          <ul className="divide-y text-sm">
            {data.extras.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  +{e.quantity.toLocaleString()} {e.kind === "searches" ? "screening searches" : "monitored entities"}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {e.source === "purchase" ? "Purchased" : "Added by WorldAML"} {fmtDate(e.created_at)}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">Valid until {fmtDate(e.expires_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
