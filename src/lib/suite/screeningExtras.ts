// Screening allowance for a client: package limits, extra packs and usage.
import { supabase } from "@/integrations/supabase/client";
export { canBuyExtras, extraExpiry } from "../../../supabase/functions/_shared/screeningExtras";

export type ExtraKind = "searches" | "monitoring";

export interface ExtraPack {
  key: string;
  kind: ExtraKind;
  quantity: number;
  price_cents: number;
  currency: string;
  label: string;
}

export interface QuotaExtra {
  id: string;
  kind: ExtraKind;
  quantity: number;
  source: "purchase" | "admin";
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface ScreeningAllowance {
  hasAccess: boolean;
  plan: string | null;
  status: string | null;
  currentPeriodEnd: string | null;
  /** Totals the client can use: package + extras. Null means unlimited. */
  searchLimit: number | null;
  monitorLimit: number | null;
  extraSearches: number;
  extraMonitoring: number;
  searchesUsed: number;
  monitorsUsed: number;
  extras: QuotaExtra[];
  packs: ExtraPack[];
}

export const formatPackPrice = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);

/** The 12 months ending on the plan renewal date, else the calendar year so far. */
export function screeningUsageWindow(currentPeriodEnd: string | null, now: Date = new Date()) {
  if (currentPeriodEnd) {
    const end = new Date(currentPeriodEnd);
    const start = new Date(end);
    start.setFullYear(start.getFullYear() - 1);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  return { start: new Date(now.getFullYear(), 0, 1).toISOString(), end: now.toISOString() };
}

/** Extras that still count: not withdrawn and not expired. */
export function activeExtraTotals(extras: Pick<QuotaExtra, "kind" | "quantity" | "expires_at" | "revoked_at">[], now: Date = new Date()) {
  const totals = { searches: 0, monitoring: 0 };
  for (const e of extras) {
    if (e.revoked_at) continue;
    if (e.expires_at && new Date(e.expires_at) <= now) continue;
    totals[e.kind] += e.quantity;
  }
  return totals;
}

export async function fetchScreeningAllowance(orgId: string): Promise<ScreeningAllowance> {
  const { data: ent, error } = await supabase.rpc("current_user_screening_entitlement");
  if (error) throw new Error(error.message);
  const row = Array.isArray(ent) ? ent[0] : null;
  const window = screeningUsageWindow(row?.current_period_end ?? null);

  const [searches, monitors, extras, packs] = await Promise.all([
    supabase.from("screening_searches").select("id", { count: "exact", head: true })
      .eq("organisation_id", orgId).eq("status", "completed")
      .gte("created_at", window.start).lte("created_at", window.end),
    supabase.from("monitoring_subjects").select("id", { count: "exact", head: true })
      .eq("organisation_id", orgId).in("status", ["active", "paused"]),
    supabase.from("screening_quota_extras")
      .select("id, kind, quantity, source, created_at, expires_at, revoked_at")
      .eq("organisation_id", orgId).is("revoked_at", null)
      .order("created_at", { ascending: false }).limit(100),
    supabase.from("screening_extra_packs")
      .select("key, kind, quantity, price_cents, currency, label")
      .eq("active", true).order("sort_order"),
  ]);
  if (extras.error) throw new Error(extras.error.message);
  if (packs.error) throw new Error(packs.error.message);

  const now = new Date();
  const live = ((extras.data ?? []) as QuotaExtra[]).filter((e) => !e.expires_at || new Date(e.expires_at) > now);
  const totals = activeExtraTotals(live, now);
  return {
    hasAccess: !!row?.has_access,
    plan: row?.plan ?? null,
    status: row?.status ?? null,
    currentPeriodEnd: row?.current_period_end ?? null,
    searchLimit: row?.search_quota_annual ?? null,
    monitorLimit: row?.monitor_quota ?? null,
    extraSearches: totals.searches,
    extraMonitoring: totals.monitoring,
    searchesUsed: searches.count ?? 0,
    monitorsUsed: monitors.count ?? 0,
    extras: live,
    packs: (packs.data ?? []) as ExtraPack[],
  };
}

async function callExtras<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("screening-extras", { body });
  if (error) {
    let message = "Could not complete your request. Please try again.";
    try {
      const detail = await (error as { context?: Response }).context?.json();
      if (detail?.error) message = String(detail.error);
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return data as T;
}

export const startExtraPackCheckout = (packKey: string) =>
  callExtras<{ url: string }>({ action: "checkout", packKey });

export const confirmExtraPackPayment = (sessionId: string) =>
  callExtras<{ credited: boolean; kind: ExtraKind; quantity: number }>({ action: "verify", sessionId });
