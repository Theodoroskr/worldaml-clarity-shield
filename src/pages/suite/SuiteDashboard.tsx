import { useQuery } from "@tanstack/react-query";
import { useSuiteModules } from "@/hooks/useSuiteModules";
import { useState, useMemo } from "react";
import {
  ChevronRight, CalendarClock, RefreshCw, Users, AlertTriangle,
  Shield, FileText, TrendingUp, Activity, BarChart3, ArrowUpRight, Clock, CalendarIcon,
} from "lucide-react";
import {
  AreaChart, Area, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid,
  PieChart, Pie, Cell,
} from "recharts";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  format, differenceInDays, addMonths, isPast, formatDistanceToNow,
  startOfMonth, startOfQuarter, startOfYear, endOfDay, subDays, startOfDay,
} from "date-fns";
import { useNavigate } from "react-router-dom";
import { useOrganisation } from "@/hooks/useOrganisation";

type RangeKey = "mtd" | "qtd" | "ytd" | "all" | "custom";
const RANGE_LABELS: Record<RangeKey, string> = {
  mtd: "Month to date",
  qtd: "Quarter to date",
  ytd: "Year to date",
  all: "All time",
  custom: "Custom",
};

const RADIAN = Math.PI / 180;
const renderCustomLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) => {
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  return percent > 0.06 ? (
    <text x={x} y={y} fill="white" textAnchor="middle" dominantBaseline="central" fontSize={11} fontWeight={600}>
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  ) : null;
};

export default function SuiteDashboard() {
  const { canOpen, isLoading: modulesLoading } = useSuiteModules();
  const { orgId, org, isLoading: orgLoading } = useOrganisation();
  const showKyc = canOpen("/suite/onboarding");
  const showScreening = canOpen("/suite/screening");
  const showCases = canOpen("/suite/case-queue");
  const hasModules = showKyc || showScreening;
  const regulator = org?.regulator ?? null;
  const navigate = useNavigate();

  // Time-range filter
  const [range, setRange] = useState<RangeKey>("all");
  const [customFrom, setCustomFrom] = useState<Date | undefined>(undefined);
  const [customTo, setCustomTo] = useState<Date | undefined>(undefined);
  const [rangeOpen, setRangeOpen] = useState(false);

  const { from, to } = useMemo(() => {
    const now = new Date();
    switch (range) {
      case "mtd": return { from: startOfMonth(now), to: endOfDay(now) };
      case "qtd": return { from: startOfQuarter(now), to: endOfDay(now) };
      case "ytd": return { from: startOfYear(now), to: endOfDay(now) };
      case "custom":
        return {
          from: customFrom ?? null,
          to: customTo ? endOfDay(customTo) : endOfDay(now),
        };
      case "all":
      default: return { from: null as Date | null, to: null as Date | null };
    }
  }, [range, customFrom, customTo]);

  const rangeLabel = useMemo(() => {
    if (range === "custom" && (customFrom || customTo)) {
      const f = customFrom ? format(customFrom, "d MMM yyyy") : "…";
      const t = customTo ? format(customTo, "d MMM yyyy") : "today";
      return `${f} – ${t}`;
    }
    return RANGE_LABELS[range];
  }, [range, customFrom, customTo]);

  const dashboard = useQuery({
    queryKey: ["suite-dashboard", orgId, showKyc, showScreening, showCases, from?.toISOString(), to?.toISOString()],
    enabled: !!orgId && !orgLoading && !modulesLoading && hasModules,
    refetchInterval: 30_000,
    queryFn: async () => {
      const load = async (allowed: boolean, query: () => any) => {
        if (!allowed) return { data: [], count: 0 };
        const result = await query();
        if (result.error) throw new Error("Dashboard data could not be loaded. Please try again.");
        return result;
      };

      const applyRange = <T extends { gte: any; lte: any }>(q: T): T => {
        let out: any = q;
        if (from) out = out.gte("created_at", from.toISOString());
        if (to) out = out.lte("created_at", to.toISOString());
        return out as T;
      };

      const [
        { count: totalCustomers },
        { count: totalAlerts },
        { count: openAlerts },
        { count: totalScreenings },
        { count: totalCases },
        { count: openCases },
        { count: totalTransactions },
        { count: flaggedTransactions },
        { data: recentCustomers },
        { data: recentAlerts },
        casesRes,
        { data: recentScreenings },
      ] = await Promise.all([
        load(showKyc, () => applyRange(supabase.from("suite_customers").select("id", { count: "exact", head: true }).eq("organisation_id", orgId))),
        load(showKyc, () => applyRange(supabase.from("suite_alerts").select("id", { count: "exact", head: true }).eq("organisation_id", orgId))),
        load(showKyc, () => applyRange(supabase.from("suite_alerts").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).in("status", ["open", "in_review"]))),
        load(showScreening, () => applyRange(supabase.from("screening_searches").select("id", { count: "exact", head: true }).eq("organisation_id", orgId))),
        load(showCases, () => applyRange(supabase.from("suite_cases").select("id", { count: "exact", head: true }).eq("organisation_id", orgId))),
        load(showCases, () => applyRange(supabase.from("suite_cases").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).in("status", ["open", "in_progress"]))),
        load(showKyc, () => applyRange(supabase.from("suite_transactions").select("id", { count: "exact", head: true }).eq("organisation_id", orgId))),
        load(showKyc, () => applyRange(supabase.from("suite_transactions").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).eq("risk_flag", true))),
        load(showKyc, () => supabase.from("suite_customers").select("id, name, type, created_at").eq("organisation_id", orgId).order("created_at", { ascending: false }).limit(3)),
        load(showKyc, () => supabase.from("suite_alerts").select("id, title, severity, status, created_at").eq("organisation_id", orgId).order("created_at", { ascending: false }).limit(5)),
        load(showCases, () => applyRange(supabase.from("suite_cases").select("id, status, closure_reason, created_at, closed_at").eq("organisation_id", orgId))),
        load(showScreening, () => supabase.from("screening_searches").select("id, reference, status, created_at").eq("organisation_id", orgId).order("created_at", { ascending: false }).limit(5)),
      ]);

      const kpi = {
        totalCustomers: totalCustomers ?? 0,
        openAlerts: openAlerts ?? 0,
        totalAlerts: totalAlerts ?? 0,
        totalScreenings: totalScreenings ?? 0,
        openCases: openCases ?? 0,
        totalCases: totalCases ?? 0,
        totalTransactions: totalTransactions ?? 0,
        flaggedTransactions: flaggedTransactions ?? 0,
      };

      // MLRO derived metrics
      const caseRows: any[] = (casesRes as any)?.data || [];
      const openRows = caseRows.filter(c => c.status === "open" || c.status === "in_progress");
      const now = Date.now();
      const avgAgeDays = openRows.length
        ? Math.round(openRows.reduce((s, c) => s + (now - new Date(c.created_at).getTime()), 0) / openRows.length / 86_400_000)
        : 0;
      const sarFiled = caseRows.filter(c => c.closure_reason === "sar_filed").length;
      const alertsCount = totalAlerts ?? 0;
      const alertToSarRatio = alertsCount > 0 ? +(sarFiled / alertsCount * 100).toFixed(1) : 0;
      const mlro = {
        backlog: openRows.length,
        avgAgeDays,
        sarFiled,
        alertToSarRatio,
      };

      // Build recent activity
      const activity: { id: string; type: string; label: string; detail: string; time: string; severity?: string }[] = [];
      (recentCustomers ?? []).forEach(c => activity.push({ id: c.id, type: "Customer", label: c.name, detail: `${c.type} onboarded`, time: c.created_at }));
      (recentAlerts ?? []).forEach(a => activity.push({ id: a.id, type: "Alert", label: a.title, detail: a.status, time: a.created_at, severity: a.severity }));
      activity.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
      (recentScreenings ?? []).forEach(c => activity.push({ id: c.id, type: "Screening", label: c.reference, detail: c.status, time: c.created_at }));
      activity.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
      const recentActivity = activity.slice(0, 8);

      const levels = ["high", "medium", "low", "critical"];
      const counts = await Promise.all(levels.map(level => load(showKyc, () =>
        applyRange(supabase.from("suite_customers").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).eq("risk_level", level))
      )));
      const total = counts.reduce((sum, r) => sum + (r.count ?? 0), 0) || 1;
      const riskDistribution = counts.map((r, i) => ({
        name: ["High Risk", "Medium Risk", "Low Risk", "Critical"][i],
        value: Math.round(((r.count ?? 0) / total) * 100),
        color: ["hsl(0,84%,60%)", "hsl(36,95%,53%)", "hsl(142,71%,45%)", "hsl(280,70%,50%)"][i],
      }));
      const trendData = showScreening ? await Promise.all(Array.from({ length: 6 }, async (_, i) => {
        const end = subDays(endOfDay(new Date()), (5 - i) * 5);
        const start = subDays(startOfDay(end), 4);
        const r = await load(true, () => supabase.from("screening_searches").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).gte("created_at", start.toISOString()).lte("created_at", end.toISOString()));
        return { date: format(end, "dd/MM"), searches: r.count ?? 0 };
      })) : [];
      return { kpi, mlro, recentActivity, riskDistribution, trendData };
    },
  });
  const loading = dashboard.isPending;
  const refreshing = dashboard.isFetching;
  const lastRefresh = new Date(dashboard.dataUpdatedAt || Date.now());
  const kpi = dashboard.data?.kpi ?? { totalCustomers: 0, openAlerts: 0, totalAlerts: 0, totalScreenings: 0, openCases: 0, totalCases: 0, totalTransactions: 0, flaggedTransactions: 0 };
  const mlro = dashboard.data?.mlro ?? { backlog: 0, avgAgeDays: 0, sarFiled: 0, alertToSarRatio: 0 };
  const recentActivity = dashboard.data?.recentActivity ?? [];
  const riskDistribution = dashboard.data?.riskDistribution ?? [];
  const trendData = dashboard.data?.trendData ?? [];

  /* ─── Compliance Calendar ─── */
  const PERIODIC_BY_REGULATOR: Record<string, { title: string; deadline: string; month?: number; day?: number; frequencyMonths?: number }[]> = {
    fincen: [
      { title: "BSA/AML Compliance Program Review", deadline: "Annual", frequencyMonths: 12 },
      { title: "OFAC Sanctions List Update", deadline: "Continuous" },
    ],
    fintrac: [
      { title: "Two-Year Effectiveness Review", deadline: "Every 2 years", frequencyMonths: 24 },
      { title: "Risk Assessment Update", deadline: "As needed / ongoing" },
    ],
    fca: [
      { title: "REP-CRIM (Annual Financial Crime Report)", deadline: "Annually (30 business days after period end)", frequencyMonths: 12 },
      { title: "AML/CTF Risk Assessment", deadline: "Ongoing / Annual review", frequencyMonths: 12 },
    ],
    cysec: [
      { title: "Annual Compliance Report (ACR)", deadline: "By 30 April", month: 3, day: 30 },
      { title: "Internal Audit Report", deadline: "Annually", frequencyMonths: 12 },
    ],
    icpac: [
      { title: "Internal Assessment Report (IAR)", deadline: "Annually", frequencyMonths: 12 },
      { title: "AML Compliance Questionnaire", deadline: "Annually", frequencyMonths: 12 },
    ],
    amld: [{ title: "Risk Assessment Review", deadline: "Ongoing" }],
    dfsa: [
      { title: "Annual MLRO Report to Senior Management", deadline: "Annually", frequencyMonths: 12 },
      { title: "Independent AML/CFT Audit", deadline: "Annually", frequencyMonths: 12 },
    ],
    cbuae: [
      { title: "Annual Compliance Officer Report", deadline: "Annually", frequencyMonths: 12 },
      { title: "Independent AML/CFT Audit", deadline: "Annually", frequencyMonths: 12 },
    ],
    cbc: [
      { title: "Annual AML/CFT Compliance Report", deadline: "Annually", frequencyMonths: 12 },
      { title: "Internal Audit Report", deadline: "Annually", frequencyMonths: 12 },
    ],
    bog: [
      { title: "Annual AML/CFT Compliance Report", deadline: "Annually", frequencyMonths: 12 },
      { title: "Internal Audit Report", deadline: "Annually", frequencyMonths: 12 },
    ],
  };

  const calendarItems = useMemo(() => {
    if (!regulator) return [];
    const obligations = PERIODIC_BY_REGULATOR[regulator.toLowerCase()] ?? [];
    const now = new Date();
    const currentYear = now.getFullYear();

    return obligations
      .map((ob) => {
        let nextDue: Date | null = null;
        let daysUntil: number | null = null;
        if (ob.month !== undefined && ob.day !== undefined) {
          nextDue = new Date(currentYear, ob.month, ob.day);
          if (isPast(nextDue)) nextDue = new Date(currentYear + 1, ob.month, ob.day);
          daysUntil = differenceInDays(nextDue, now);
        } else if (ob.frequencyMonths) {
          nextDue = new Date(currentYear, ob.frequencyMonths - 1, 1);
          while (isPast(nextDue)) nextDue = addMonths(nextDue, ob.frequencyMonths);
          daysUntil = differenceInDays(nextDue, now);
        }
        const status =
          daysUntil !== null && daysUntil < 0 ? "overdue"
          : daysUntil !== null && daysUntil <= 30 ? "urgent"
          : daysUntil !== null && daysUntil <= 90 ? "upcoming"
          : nextDue ? "on-track" : "continuous";
        return { title: ob.title, deadline: ob.deadline, nextDue, daysUntil, status };
      })
      .sort((a, b) => {
        const order: Record<string, number> = { overdue: 0, urgent: 1, upcoming: 2, "on-track": 3, continuous: 4 };
        const diff = (order[a.status] ?? 5) - (order[b.status] ?? 5);
        if (diff !== 0) return diff;
        if (a.daysUntil !== null && b.daysUntil !== null) return a.daysUntil - b.daysUntil;
        return 0;
      });
  }, [regulator]);

  if (orgLoading || modulesLoading) return <div className="p-6 text-muted-foreground">Loading dashboard…</div>;
  if (!hasModules) return (
    <div className="p-6">
      <Card><CardContent className="p-8 text-center space-y-4">
        <h1 className="text-2xl font-bold">No modules enabled</h1>
        <p className="text-muted-foreground">Your dashboard will appear when a module is enabled for you. Check Settings → Modules or ask your Suite admin for access.</p>
        <Button onClick={() => navigate("/suite/settings?tab=modules")}>Settings → Modules</Button>
      </CardContent></Card>
    </div>
  );
  if (dashboard.isError) return <div className="p-6 space-y-4"><h1 className="text-2xl font-bold">Dashboard unavailable</h1><p>Dashboard data could not be loaded. Please try again.</p><Button onClick={() => dashboard.refetch()}>Try again</Button></div>;
  if (loading) return <div className="p-6 text-muted-foreground">Loading dashboard…</div>;

  return (
    <div className="p-4 sm:p-6 space-y-6 animate-fade-in">
      {/* Header with refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Compliance Operations Center</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Real-time overview{loading ? " — loading…" : ""}
            {!loading && <span className="ml-2 text-xs">· Updated {formatDistanceToNow(lastRefresh, { addSuffix: true })}</span>}
            <span className="ml-2 text-xs">· Period: <span className="font-medium text-foreground">{rangeLabel}</span></span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* Time-range filter */}
          <div className="hidden md:flex items-center rounded-md border border-border bg-card p-0.5">
            {(["mtd", "qtd", "ytd", "all"] as RangeKey[]).map((k) => (
              <button
                key={k}
                onClick={() => setRange(k)}
                className={cn(
                  "px-2.5 py-1 text-xs font-medium rounded-sm transition-colors",
                  range === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {k.toUpperCase()}
              </button>
            ))}
          </div>
          <Popover open={rangeOpen} onOpenChange={setRangeOpen}>
            <PopoverTrigger asChild>
              <Button
                variant={range === "custom" ? "default" : "outline"}
                size="sm"
                className="gap-1.5"
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                {range === "custom" ? rangeLabel : "Custom"}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-3 space-y-3" align="end">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs font-medium mb-1.5 text-muted-foreground">From</p>
                  <Calendar
                    mode="single"
                    selected={customFrom}
                    onSelect={setCustomFrom}
                    initialFocus
                    className={cn("p-0 pointer-events-auto")}
                  />
                </div>
                <div>
                  <p className="text-xs font-medium mb-1.5 text-muted-foreground">To</p>
                  <Calendar
                    mode="single"
                    selected={customTo}
                    onSelect={setCustomTo}
                    className={cn("p-0 pointer-events-auto")}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => { setCustomFrom(undefined); setCustomTo(undefined); }}
                >
                  Clear
                </Button>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setRangeOpen(false)}>Cancel</Button>
                  <Button
                    size="sm"
                    disabled={!customFrom && !customTo}
                    onClick={() => { setRange("custom"); setRangeOpen(false); }}
                  >
                    Apply
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
          <Button
            variant="outline" size="sm"
            onClick={() => dashboard.refetch()}
            disabled={refreshing}
            className="gap-1.5"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {/* ══════════ LIVE OVERVIEW KPI CARDS ══════════ */}
      <div>
        <h2 className="text-lg font-semibold text-foreground mb-3 flex items-center gap-2">
          <Activity className="h-4.5 w-4.5 text-primary" /> Live Overview
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {canOpen("/suite/onboarding") && (
          <Card className="group hover:shadow-md transition-all cursor-pointer border-border" onClick={() => navigate("/suite/onboarding")}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Customers</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{kpi.totalCustomers.toLocaleString()}</p>
                </div>
                <div className="p-2 rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                  <Users className="h-5 w-5" />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                <ArrowUpRight className="h-3 w-3 text-primary" /> View onboarding →
              </p>
            </CardContent>
          </Card>
          )}

          {canOpen("/suite/alerts") && (
          <Card className="group hover:shadow-md transition-all cursor-pointer border-border" onClick={() => navigate("/suite/alerts")}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Open Alerts</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{kpi.openAlerts.toLocaleString()}</p>
                </div>
                <div className={cn("p-2 rounded-lg transition-colors", kpi.openAlerts > 0 ? "bg-destructive/10 text-destructive" : "bg-emerald-50 text-emerald-600")}>
                  <AlertTriangle className="h-5 w-5" />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Progress value={kpi.totalAlerts > 0 ? Math.round((kpi.openAlerts / kpi.totalAlerts) * 100) : 0} className="h-1.5 flex-1" />
                <span className="text-xs text-muted-foreground">{kpi.totalAlerts > 0 ? Math.round((kpi.openAlerts / kpi.totalAlerts) * 100) : 0}% open</span>
              </div>
            </CardContent>
          </Card>
          )}

          {canOpen("/suite/screening") && (
          <Card className="group hover:shadow-md transition-all cursor-pointer border-border" onClick={() => navigate("/suite/screening")}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Screenings</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{kpi.totalScreenings.toLocaleString()}</p>
                </div>
                <div className="p-2 rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                  <Shield className="h-5 w-5" />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                <BarChart3 className="h-3 w-3" /> Selected period
              </p>
            </CardContent>
          </Card>
          )}

          {canOpen("/suite/case-queue") && (
          <Card className="group hover:shadow-md transition-all cursor-pointer border-border" onClick={() => navigate("/suite/case-queue?status=open")}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Open Cases</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{kpi.openCases.toLocaleString()}</p>
                </div>
                <div className="p-2 rounded-lg bg-amber-50 text-amber-600 group-hover:bg-amber-500 group-hover:text-white transition-colors">
                  <FileText className="h-5 w-5" />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2">of {kpi.totalCases} total cases</p>
            </CardContent>
          </Card>
          )}

          {canOpen("/suite/transactions") && (
          <Card className="group hover:shadow-md transition-all cursor-pointer border-border" onClick={() => navigate("/suite/transactions")}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Transactions</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{kpi.totalTransactions.toLocaleString()}</p>
                </div>
                <div className="p-2 rounded-lg bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                  <TrendingUp className="h-5 w-5" />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                <Activity className="h-3 w-3" /> Monitored volume
              </p>
            </CardContent>
          </Card>
          )}

          {canOpen("/suite/transactions") && (
          <Card className="group hover:shadow-md transition-all cursor-pointer border-border" onClick={() => navigate("/suite/transactions")}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Flagged TXNs</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{kpi.flaggedTransactions.toLocaleString()}</p>
                </div>
                <div className={cn("p-2 rounded-lg transition-colors", kpi.flaggedTransactions > 0 ? "bg-destructive/10 text-destructive" : "bg-emerald-50 text-emerald-600")}>
                  <AlertTriangle className="h-5 w-5" />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Progress value={kpi.totalTransactions > 0 ? Math.round((kpi.flaggedTransactions / kpi.totalTransactions) * 100) : 0} className="h-1.5 flex-1" />
                <span className="text-xs text-muted-foreground">{kpi.totalTransactions > 0 ? Math.round((kpi.flaggedTransactions / kpi.totalTransactions) * 100) : 0}% flagged</span>
              </div>
            </CardContent>
          </Card>
          )}
        </div>
      </div>

      {/* ══════════ MLRO METRICS (drill-down into Case Queue) ══════════ */}
      {showCases && (() => {
        const iso = (d: Date | null) => d ? d.toISOString().slice(0, 10) : "";
        const withPeriod = (extra: Record<string, string>) => {
          const p = new URLSearchParams(extra);
          if (from) p.set("createdFrom", iso(from));
          if (to) p.set("createdTo", iso(to));
          return `/suite/case-queue?${p.toString()}`;
        };
        const agedCutoff = iso(new Date(Date.now() - 7 * 86_400_000));
        const mlroCards = [
          {
            label: "Case Backlog",
            value: mlro.backlog.toLocaleString(),
            hint: "Open + in-progress cases",
            tone: "bg-amber-50 text-amber-600",
            href: withPeriod({ status: "open" }),
          },
          {
            label: "Avg Case Age",
            value: `${mlro.avgAgeDays}d`,
            hint: "Older than 7 days →",
            tone: "bg-orange-50 text-orange-600",
            href: `/suite/case-queue?status=open&createdTo=${agedCutoff}`,
          },
          {
            label: "SARs Filed",
            value: mlro.sarFiled.toLocaleString(),
            hint: "closure = SAR/STR filed",
            tone: "bg-emerald-50 text-emerald-600",
            href: withPeriod({ status: "closed", closureReason: "sar_filed" }),
          },
          {
            label: "Alert → SAR Ratio",
            value: `${mlro.alertToSarRatio}%`,
            hint: `${mlro.sarFiled} SARs / ${kpi.totalAlerts} alerts`,
            tone: "bg-primary/10 text-primary",
            href: withPeriod({ status: "all", closureReason: "sar_filed" }),
          },
        ].filter(c => showKyc || c.label === "Case Backlog" || c.label === "Avg Case Age");
        return (
          <div>
            <h2 className="text-lg font-semibold text-foreground mb-3 flex items-center gap-2">
              <FileText className="h-4.5 w-4.5 text-primary" /> MLRO Metrics
              <span className="text-xs font-normal text-muted-foreground">· click any card to open the Case Queue with these filters applied</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {mlroCards.map(c => (
                <Card
                  key={c.label}
                  onClick={() => navigate(c.href)}
                  className="group cursor-pointer hover:shadow-md hover:border-primary/50 transition-all border-border"
                >
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{c.label}</p>
                        <p className="text-3xl font-bold text-foreground mt-1">{c.value}</p>
                      </div>
                      <div className={cn("p-2 rounded-lg", c.tone)}>
                        <ArrowUpRight className="h-5 w-5" />
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground mt-2">{c.hint}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        );
      })()}



      {/* ══════════ CHARTS ROW (widgets) ══════════ */}
      <div className={cn("grid grid-cols-1 gap-5", showKyc && showScreening && "lg:grid-cols-[1fr_300px]")}>
        {showScreening && (
        <div className="bg-card rounded-xl border border-border">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div>
              <h2 className="font-semibold text-foreground">Screening Trend</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Last 30 days</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-primary inline-block" />Searches</span>
            </div>
          </div>
          <div className="p-5">
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={trendData} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="clearGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(221,83%,35%)" stopOpacity={0.15} />
                    <stop offset="95%" stopColor="hsl(221,83%,35%)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(220,13%,91%)" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "hsl(220,9%,46%)" }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "hsl(220,9%,46%)" }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ background: "white", border: "1px solid hsl(220,13%,88%)", borderRadius: 8, fontSize: 12 }} />
                <Area type="monotone" dataKey="searches" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#clearGrad)" name="Searches" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        )}

        {showKyc && (<div className="bg-card rounded-xl border border-border">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="font-semibold text-foreground">Risk Distribution</h2>
            <p className="text-xs text-muted-foreground mt-0.5">% of customers by risk level</p>
          </div>
          <div className="p-4 flex flex-col items-center">
            <ResponsiveContainer width="100%" height={170}>
              <PieChart>
                <Pie data={riskDistribution} cx="50%" cy="50%" innerRadius={45} outerRadius={70} paddingAngle={3} dataKey="value" labelLine={false} label={renderCustomLabel}>
                  {riskDistribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(val: number) => [`${val}%`, ""]} />
              </PieChart>
            </ResponsiveContainer>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 w-full text-xs">
              {riskDistribution.map((d) => (
                <div key={d.name} className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.color }} />
                  <span className="text-muted-foreground truncate">{d.name}</span>
                  <span className="font-bold text-foreground ml-auto">{d.value}%</span>
                </div>
              ))}
            </div>
          </div>
        </div>)}
      </div>

      {/* ══════════ COMPLIANCE CALENDAR + RECENT ACTIVITY ══════════ */}
      <div className={cn("grid grid-cols-1 gap-5", showKyc && "lg:grid-cols-2")}>
        {/* Compliance Calendar */}
        {showKyc && (<div className="bg-card rounded-xl border border-border">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-primary" />
              <div>
                <h2 className="font-semibold text-foreground">Compliance Calendar</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Upcoming periodic filing deadlines</p>
              </div>
            </div>
            <button
              onClick={() => navigate("/suite/regulatory")}
              className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-medium transition-colors"
            >
              View all <ChevronRight className="w-3 h-3" />
            </button>
          </div>
          <div className="p-4 max-h-[320px] overflow-y-auto">
            {!regulator ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                Set your regulator in{" "}
                <button onClick={() => navigate("/suite/settings")} className="text-primary underline underline-offset-2 hover:text-primary/80">
                  Settings
                </button>{" "}
                to see filing deadlines.
              </p>
            ) : calendarItems.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">No periodic obligations found for your regulator.</p>
            ) : (
              <div className="divide-y divide-border">
                {calendarItems.map((item, i) => (
                  <div key={i} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="shrink-0">
                      {item.status === "overdue" ? (
                        <div className="w-2.5 h-2.5 rounded-full bg-destructive animate-pulse" />
                      ) : item.status === "urgent" ? (
                        <div className="w-2.5 h-2.5 rounded-full bg-orange-500" />
                      ) : item.status === "upcoming" ? (
                        <div className="w-2.5 h-2.5 rounded-full bg-yellow-500" />
                      ) : item.status === "on-track" ? (
                        <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                      ) : (
                        <div className="w-2.5 h-2.5 rounded-full bg-muted-foreground/30" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-medium text-foreground truncate block">{item.title}</span>
                    </div>
                    <div className="text-right shrink-0">
                      {item.nextDue ? (
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-foreground">{format(item.nextDue, "d MMM yyyy")}</div>
                          <Badge
                            variant="outline"
                            className={cn("text-[10px] px-1.5 py-0",
                              item.status === "overdue" && "border-destructive/40 text-destructive bg-destructive/5",
                              item.status === "urgent" && "border-orange-300 text-orange-700 bg-orange-50",
                              item.status === "upcoming" && "border-yellow-300 text-yellow-700 bg-yellow-50",
                              item.status === "on-track" && "border-emerald-300 text-emerald-700 bg-emerald-50",
                            )}
                          >
                            {item.daysUntil !== null && item.daysUntil >= 0
                              ? `${item.daysUntil}d left`
                              : item.daysUntil !== null
                              ? `${Math.abs(item.daysUntil)}d overdue`
                              : ""}
                          </Badge>
                        </div>
                      ) : (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">{item.deadline}</Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>)}

        {/* Recent Activity */}
        <div className="bg-card rounded-xl border border-border">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="font-semibold text-foreground flex items-center gap-2">
              <Clock className="w-4 h-4 text-muted-foreground" /> Recent Activity
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">Latest events from your enabled modules</p>
          </div>
          <div className="max-h-[320px] overflow-y-auto divide-y divide-border">
            {recentActivity.length > 0 ? recentActivity.map((item) => (
              <div key={`${item.type}-${item.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-muted/30 transition-colors">
                <div className={cn("flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center",
                  item.type === "Alert"
                    ? item.severity === "critical" ? "bg-destructive/10" : item.severity === "high" ? "bg-orange-50" : "bg-amber-50"
                    : "bg-primary/10"
                )}>
                  {item.type === "Alert" && <AlertTriangle className={cn("h-3.5 w-3.5", item.severity === "critical" ? "text-destructive" : item.severity === "high" ? "text-orange-600" : "text-amber-600")} />}
                  {item.type === "Screening" && <Shield className="h-3.5 w-3.5 text-primary" />}
                  {item.type === "Customer" && <Users className="h-3.5 w-3.5 text-primary" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{item.detail}</p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <Badge variant="outline" className="text-[10px] capitalize">{item.type}</Badge>
                  <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                    {formatDistanceToNow(new Date(item.time), { addSuffix: true })}
                  </span>
                </div>
              </div>
            )) : (
              <p className="text-sm text-muted-foreground text-center py-8">
                {loading ? "Loading…" : "No recent activity yet."}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
