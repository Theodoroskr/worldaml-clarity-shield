import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Award, BarChart3, CheckCircle2, DollarSign, FileBadge, GraduationCap, PlayCircle,
  ShoppingCart, TriangleAlert, Users, ArrowRight,
} from "lucide-react";
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import AdminActionRequired from "@/components/admin/AdminActionRequired";
import AdminFilters from "@/components/admin/AdminFilters";
import DataFreshness from "@/components/admin/DataFreshness";
import { Funnel, KpiCard, Panel, RankList, SectionHeading } from "@/components/admin/AnalyticsPrimitives";
import { useAdminAnalytics } from "@/hooks/useAdminAnalytics";
import { useAdminRealtime } from "@/hooks/useAdminRealtime";
import {
  DateRange, RANGE_LABELS, RangeKey, fmtEurCents, fmtNum, isPartialPeriod, pctChange, resolveRange,
} from "@/lib/adminAnalytics";
import { exportSummaryCsv, exportSummaryPdf } from "@/lib/adminReportExport";
import { ACADEMY_EVENT_TYPES } from "@/lib/adminAreas";

/** Checkout outcomes the shared analytics feed does not carry. */
async function loadCheckoutCounts(range: DateRange) {
  const from = range.from.toISOString();
  const to = range.to.toISOString();
  const [abandoned, pdfSales] = await Promise.all([
    supabase
      .from("academy_course_purchases")
      .select("id", { count: "exact", head: true })
      .eq("status", "expired")
      .gte("created_at", from)
      .lt("created_at", to),
    supabase
      .from("academy_certificate_payments" as any)
      .select("certificate_id", { count: "exact", head: true })
      .eq("status", "paid")
      .gte("paid_at", from)
      .lt("paid_at", to),
  ]);
  if (abandoned.error) throw abandoned.error;
  if (pdfSales.error) throw pdfSales.error;
  return { abandoned: abandoned.count ?? 0, pdfSales: pdfSales.count ?? 0 };
}

export default function AcademyAdminDashboard() {
  const navigate = useNavigate();
  const [rangeKey, setRangeKey] = useState<RangeKey>("last_30_days");
  const [custom, setCustom] = useState<DateRange>(resolveRange("last_30_days"));
  const [liveAt, setLiveAt] = useState<number | null>(null);

  const range = useMemo(() => resolveRange(rangeKey, custom), [rangeKey, custom]);
  const partial = isPartialPeriod(range);
  const rangeLabel = rangeKey === "custom"
    ? `${format(range.from, "d MMM")} – ${format(range.to, "d MMM yyyy")}`
    : RANGE_LABELS[rangeKey];

  const { data: a, isLoading, isFetching, refetch, error } = useAdminAnalytics(range);
  const checkouts = useQuery({
    queryKey: ["academy-admin-checkouts", range.from.toISOString(), range.to.toISOString()],
    queryFn: () => loadCheckoutCounts(range),
    staleTime: 60_000,
  });

  const refreshAll = () => { refetch(); checkouts.refetch(); };
  useAdminRealtime(["academy_course_purchases"], () => { setLiveAt(Date.now()); refreshAll(); });

  const series = a?.series?.map((p) => ({ ...p, bucket: format(new Date(p.date), "d MMM") })) ?? [];
  const spark = (key: "revenue_cents" | "orders" | "certificates" | "starts") =>
    a?.series?.map((p) => Number(p[key] ?? 0)) ?? [];

  const actionItems = a
    ? [
        { label: "Unreconciled purchases", value: a.actions.unreconciled_purchases, path: "/academy-admin/reconcile-purchases" },
        { label: "Published courses missing pricing", value: a.actions.courses_missing_price, path: "/academy-admin/courses" },
      ].filter((i) => (i.value ?? 0) > 0)
    : [];

  const exceptions = useMemo(() => {
    if (!a || partial) return [];
    const out: { text: string; path: string }[] = [];
    const rev = pctChange(a.current.revenue_cents, a.previous.revenue_cents);
    if (rev !== null && rev <= -25) out.push({ text: `Revenue down ${Math.abs(rev)}% vs previous period`, path: "/academy-admin/purchase-status" });
    if (a.academy.completion_rate < 40) out.push({ text: `Completion rate is ${a.academy.completion_rate}%`, path: "/academy-admin/funnel" });
    return out;
  }, [a, partial]);

  const checkoutValue = (n: number | undefined) =>
    checkouts.isError ? "—" : checkouts.isLoading ? "…" : fmtNum(n ?? 0);

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Academy Admin</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Learners, courses, certificates and Academy sales only — every figure is queried live from the database.
          </p>
          <DataFreshness
            className="mt-1"
            updatedAt={a?.generated_at ?? null}
            live={!!liveAt}
            refreshing={isFetching}
            onRefresh={refreshAll}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AdminFilters
            rangeKey={rangeKey}
            onRangeKey={(k) => { setRangeKey(k); if (k !== "custom") setCustom(resolveRange(k)); }}
            custom={custom}
            onCustom={setCustom}
            portal="academy"
            onPortal={() => {}}
            portals={["academy"]}
            onRefresh={refreshAll}
            refreshing={isFetching}
            lastUpdated={a?.generated_at ?? null}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-9" disabled={!a}>Download report</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="bg-popover z-50">
              <DropdownMenuItem onClick={() => a && exportSummaryPdf(a, rangeLabel, "academy")}>Summary PDF</DropdownMenuItem>
              <DropdownMenuItem onClick={() => a && exportSummaryCsv(a, rangeLabel, "academy")}>Summary CSV</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate("/academy-admin/reports")}>Scheduled reports…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <AdminActionRequired eventTypes={[...ACADEMY_EVENT_TYPES]} />

      {error && (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">
            Could not load Academy metrics from the backend. Try refreshing.
          </CardContent>
        </Card>
      )}
      {checkouts.isError && (
        <p className="text-xs text-destructive">Abandoned checkout and certificate PDF counts could not be loaded.</p>
      )}

      {partial && (
        <p className="text-[11px] text-muted-foreground">
          The selected period is still in progress — period-on-period comparisons are hidden to avoid misleading figures.
        </p>
      )}

      {isLoading || !a ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, i) => (
            <Card key={i} className="border-border">
              <CardContent className="p-4 space-y-2">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-8 w-16" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <>
          <section className="space-y-2">
            <SectionHeading title="Learning" hint={rangeLabel} />
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
              <KpiCard label="Active Learners" value={fmtNum(a.academy.learners_with_activity)} icon={Users} color="text-blue-500" scope="With activity" path="/academy-admin/signups" />
              <KpiCard label="Courses Started" value={fmtNum(a.current.courses_started)} icon={PlayCircle} color="text-purple-500" scope="Period" delta={pctChange(a.current.courses_started, a.previous.courses_started)} partial={partial} spark={spark("starts")} path="/academy-admin/funnel" />
              <KpiCard label="Courses Completed" value={fmtNum(a.current.courses_completed)} icon={CheckCircle2} color="text-emerald-500" scope="Period" delta={pctChange(a.current.courses_completed, a.previous.courses_completed)} partial={partial} path="/academy-admin/funnel" />
              <KpiCard label="Certificates Issued" value={fmtNum(a.current.certificates)} icon={Award} color="text-amber-500" scope="Period" delta={pctChange(a.current.certificates, a.previous.certificates)} partial={partial} spark={spark("certificates")} path="/academy-admin/recognition" />
              <KpiCard label="Certificates" value={fmtNum(a.lifetime.certificates)} icon={GraduationCap} color="text-amber-500" scope="Lifetime" path="/academy-admin/recognition" />
            </div>
          </section>

          <section className="space-y-2">
            <SectionHeading title="Sales" hint={rangeLabel} />
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
              <KpiCard label="Revenue" value={fmtEurCents(a.current.revenue_cents)} icon={DollarSign} color="text-emerald-500" scope="Period" delta={pctChange(a.current.revenue_cents, a.previous.revenue_cents)} partial={partial} spark={spark("revenue_cents")} path="/academy-admin/purchase-status" />
              <KpiCard label="Paid Orders" value={fmtNum(a.current.paid_orders)} icon={BarChart3} color="text-emerald-500" scope="Period" delta={pctChange(a.current.paid_orders, a.previous.paid_orders)} partial={partial} spark={spark("orders")} path="/academy-admin/purchase-status" />
              <KpiCard label="Paying Learners" value={fmtNum(a.academy.paying_users)} icon={Users} color="text-primary" scope="Lifetime" note={`${fmtNum(a.academy.repeat_purchasers)} repeat buyers`} path="/academy-admin/purchase-status" />
              <KpiCard label="Abandoned Checkouts" value={checkoutValue(checkouts.data?.abandoned)} icon={ShoppingCart} color="text-amber-500" scope="Period" note="Left unpaid, per course" path="/academy-admin/purchase-status" />
              <KpiCard label="Certificate PDFs Sold" value={checkoutValue(checkouts.data?.pdfSales)} icon={FileBadge} color="text-cyan-500" scope="Period" note="€4.99 optional PDF" />
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Panel title="Revenue over time">
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 10 }} minTickGap={20} />
                    <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => `€${Math.round(v / 100)}`} />
                    <Tooltip formatter={(v: number) => fmtEurCents(v)} contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", fontSize: 12 }} />
                    <Area type="monotone" dataKey="revenue_cents" name="Revenue" stroke="hsl(var(--primary))" fill="hsl(var(--primary) / 0.2)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[10px] text-muted-foreground">Academy course payments in EUR.</p>
            </Panel>

            <Panel
              title="Learner funnel"
              action={<Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => navigate("/academy-admin/funnel")}>Details <ArrowRight className="w-3 h-3 ml-1" /></Button>}
            >
              <Funnel steps={[
                { label: "Signups", value: a.academy.funnel.signups },
                { label: "Course started", value: a.academy.funnel.started },
                { label: "Course completed", value: a.academy.funnel.completed },
                { label: "Certificate issued", value: a.academy.funnel.certified },
              ]} />
              <p className="text-[11px] text-muted-foreground">
                Completion rate {a.academy.completion_rate}% · {fmtNum(a.academy.no_activity_users)} learners with no activity yet
              </p>
            </Panel>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Panel title="Top courses">
              <RankList items={a.academy.top_courses.map((c) => ({ label: c.title, value: c.enrolments, sub: `${c.completions} completed` }))} />
            </Panel>
            <Panel title="Revenue by course">
              <RankList items={a.academy.revenue_by_course.map((c) => ({ label: c.slug, value: c.orders, sub: fmtEurCents(c.revenue_cents) }))} />
            </Panel>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Panel title="Needs attention">
              {actionItems.length === 0 ? (
                <p className="text-xs text-muted-foreground flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> Nothing needs attention right now.</p>
              ) : (
                <div className="space-y-1">
                  {actionItems.map((i) => (
                    <button
                      key={i.label}
                      onClick={() => navigate(i.path)}
                      className="w-full flex items-center justify-between gap-3 px-2 py-2 rounded-md text-left text-xs hover:bg-muted transition-colors"
                    >
                      <span className="text-foreground">{i.label}</span>
                      <span className="flex items-center gap-2">
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{i.value}</Badge>
                        <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Exceptions">
              {exceptions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {partial ? "Comparisons run once the selected period has completed." : "No threshold breaches for this period."}
                </p>
              ) : (
                <div className="space-y-1">
                  {exceptions.map((e) => (
                    <button
                      key={e.text}
                      onClick={() => navigate(e.path)}
                      className="w-full flex items-center gap-2 px-2 py-2 rounded-md text-left text-xs hover:bg-muted transition-colors"
                    >
                      <TriangleAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="text-foreground">{e.text}</span>
                    </button>
                  ))}
                </div>
              )}
            </Panel>
          </section>
        </>
      )}
    </div>
  );
}
