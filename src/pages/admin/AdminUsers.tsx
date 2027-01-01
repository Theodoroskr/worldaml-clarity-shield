import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Loader2, Search, Shield, ShieldCheck, ShieldX, KeyRound, UserMinus, FileText, Send, History, Handshake, ExternalLink, Download, Table2, X, MoreHorizontal } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { REGULATORY_PROFILES, REGULATOR_OPTIONS } from "@/data/regulatoryProfiles";
import AdminUserDetailDialog, { RevenueItem } from "@/components/admin/AdminUserDetailDialog";
import type { UpsellTemplate } from "@/lib/upsellRecommendation";
import { exportRowsAsCsv, exportRowsAsXlsx } from "@/lib/adminUserExport";
import UserIntelFilters from "@/components/admin/UserIntelFilters";
import UserIntelSummary from "@/components/admin/UserIntelSummary";
import UserIntelExportDialog, { ExportScope } from "@/components/admin/UserIntelExportDialog";
import {
  COLUMN_DEFS, EMPTY_FILTERS, EnrichedUser, FilterState, LIFECYCLE_LABELS, SavedSegment, SortKey,
  USER_TYPE_LABELS, applyIntelFilters, deleteSegment as deleteSegmentFn, enrichUser, formatAge, formatDate,
  isFreeLearner, loadColumns, loadSavedSegments, newCondition, persistColumns, saveSegment as saveSegmentFn, sortUsers,
} from "@/lib/adminUserIntel";


interface Profile {
  id: string;
  user_id: string;
  email: string | null;
  full_name: string | null;
  company_name: string | null;
  status: string;
  subscription_tier: string;
  suite_access_granted_at: string | null;
  regulator: string | null;
  created_at: string;
  signup_source: string | null;
  signup_landing_path: string | null;
  signup_referrer: string | null;
  signup_utm: Record<string, string> | null;
  marketing_consent: boolean | null;
  marketing_consent_at: string | null;
  marketing_opt_out_at: string | null;
  [key: string]: any;
}

interface RevenueEntry { total: number; currency: string; items: RevenueItem[] }
const EMPTY_REVENUE: RevenueEntry = { total: 0, currency: "EUR", items: [] };

const formatMoney = (cents: number, currency = "EUR") =>
  new Intl.NumberFormat("en-IE", { style: "currency", currency, maximumFractionDigits: 0 }).format(cents / 100);


type EligibilityReason =
  | "explicit_consent"
  | "legitimate_interest"
  | "opted_out"
  | "account_not_approved"
  | "account_too_new"
  | "already_customer"
  | "user_not_found"
  | "not_eligible";

const REASON_LABELS: Record<string, string> = {
  explicit_consent: "Opted in",
  legitimate_interest: "Legitimate interest",
  opted_out: "Opted out of marketing",
  account_not_approved: "Account not approved",
  account_too_new: "Account under 30 days old",
  already_customer: "Already a Suite customer",
  user_not_found: "Not a registered user",
  not_eligible: "Not eligible",
};

function evaluateEligibility(p: Profile): { eligible: boolean; reason: EligibilityReason } {
  if (p.marketing_opt_out_at) return { eligible: false, reason: "opted_out" };
  if (p.marketing_consent) return { eligible: true, reason: "explicit_consent" };
  if (p.status !== "approved") return { eligible: false, reason: "account_not_approved" };
  const ageMs = Date.now() - new Date(p.created_at).getTime();
  if (ageMs < 30 * 24 * 60 * 60 * 1000) return { eligible: false, reason: "account_too_new" };
  if (p.subscription_tier === "suite" || p.subscription_tier === "enterprise") {
    return { eligible: false, reason: "already_customer" };
  }
  return { eligible: true, reason: "legitimate_interest" };
}


const EMAIL_RE = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i;

const normalizeEmail = (value: string | null | undefined) => {
  const cleaned = (value || "")
    .trim()
    .replace(/^mailto:/i, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
  const displayMatch = cleaned.match(/<([^<>]+)>$/);
  return (displayMatch?.[1] ?? cleaned).trim().toLowerCase();
};

export default function AdminUsers() {
  const { user } = useAuth();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [userRoles, setUserRoles] = useState<Record<string, string[]>>({});
  const [revenue, setRevenue] = useState<Record<string, RevenueEntry>>({});
  const [detailProfile, setDetailProfile] = useState<Profile | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPreset, setExportPreset] = useState<"30d" | "90d" | "12m" | "ytd" | "all" | "custom">("30d");
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [partnerApplicantIds, setPartnerApplicantIds] = useState<Set<string>>(new Set());
  const [partnerApplicantEmails, setPartnerApplicantEmails] = useState<Set<string>>(new Set());
  const [partnerAppMeta, setPartnerAppMeta] = useState<Record<string, { status: string; partner_type: string | null; company_name: string | null; created_at: string }>>({});

  // ---- User intelligence layer (additive) ----
  const [lastSignIn, setLastSignIn] = useState<Record<string, string | null>>({});
  const [academyAgg, setAcademyAgg] = useState<Record<string, { courses: number; completed: number; lastAt: string | null }>>({});
  const [certCounts, setCertCounts] = useState<Record<string, number>>({});
  const [purchaseAgg, setPurchaseAgg] = useState<Record<string, { paid: number; pending: number; lastAt: string | null; annualPass: boolean }>>({});
  const [businessByEmail, setBusinessByEmail] = useState<Record<string, string>>({});
  const [partnerByUserId, setPartnerByUserId] = useState<Record<string, string>>({});
  const [activityAvailable, setActivityAvailable] = useState(true);
  const [intelFilters, setIntelFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [columns, setColumns] = useState<string[]>(loadColumns());
  const [sortKey, setSortKey] = useState<SortKey>("registered");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [savedSegments, setSavedSegments] = useState<SavedSegment[]>(loadSavedSegments());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState("corporate");




  // Grant Suite dialog state
  const [grantDialog, setGrantDialog] = useState<{ open: boolean; profile: Profile | null }>({ open: false, profile: null });
  const [selectedRegulator, setSelectedRegulator] = useState("");
  const [upsellDialog, setUpsellDialog] = useState<{ open: boolean; profile: Profile | null }>({ open: false, profile: null });
  const [upsellTemplate, setUpsellTemplate] = useState<UpsellTemplate>("suite-upsell");
  const [upsellData, setUpsellData] = useState<Record<string, any> | undefined>(undefined);
  const [upsellSending, setUpsellSending] = useState(false);
  const [upsellCounts, setUpsellCounts] = useState<Record<string, number>>({});
  const [historyDialog, setHistoryDialog] = useState<{ open: boolean; profile: Profile | null }>({ open: false, profile: null });
  const [historyRows, setHistoryRows] = useState<Array<{ id: string; template_id: string; created_at: string; sent_by: string | null }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const openHistory = async (profile: Profile) => {
    setHistoryDialog({ open: true, profile });
    setHistoryLoading(true);
    setHistoryRows([]);
    const query = supabase
      .from("admin_upsell_email_log")
      .select("id, template_id, created_at, sent_by")
      .order("created_at", { ascending: false });
    const { data } = profile.user_id
      ? await query.or(`recipient_user_id.eq.${profile.user_id},recipient_email.eq.${profile.email}`)
      : await query.eq("recipient_email", profile.email ?? "");
    setHistoryRows((data as any) || []);
    setHistoryLoading(false);
  };

  const sendUpsellEmail = async () => {
    const recipientEmail = normalizeEmail(upsellDialog.profile?.email);
    if (!recipientEmail || /[\s,;<>]/.test(recipientEmail) || !EMAIL_RE.test(recipientEmail)) {
      toast.error("This user does not have a valid email address.");
      return;
    }
    setUpsellSending(true);
    try {
      const { data, error } = await supabase.functions.invoke("send-upsell-email", {
        body: {
          recipientEmail,
          recipientName: upsellDialog.profile.full_name || "",
          templateId: upsellTemplate,
          templateData: upsellData,
        },
      });
      if (error) {
        // Try to surface the real error message from the function response body
        let detail = error.message;
        try {
          const ctx: any = (error as any).context;
          const body = ctx && typeof ctx.json === "function" ? await ctx.json() : null;
          if (body?.error) detail = body.error;
        } catch { /* ignore */ }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(data.error);
      toast.success(`Upsell email sent to ${recipientEmail}`);
      setUpsellDialog({ open: false, profile: null });
      const key = upsellDialog.profile?.user_id || recipientEmail;
      setUpsellCounts(prev => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
    } catch (err: any) {
      toast.error(err.message || "Failed to send email");
    } finally {
      setUpsellSending(false);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    const [{ data: p }, { data: r }, { data: logs }, { data: pa }, { data: acad }, { data: prod },
      { data: activity, error: activityError }, { data: progress }, { data: certs }, { data: bmembers }, { data: partnerRows }] = await Promise.all([
      supabase.from("profiles").select("*").order("created_at", { ascending: false }),
      supabase.from("user_roles").select("*"),
      supabase.from("admin_upsell_email_log").select("recipient_user_id, recipient_email"),
      supabase.from("partner_applications").select("user_id, email, status, partner_type, company_name, created_at").order("created_at", { ascending: false }),
      supabase.from("academy_course_purchases").select("user_id, course_slug, amount_cents, currency, status, paid_at, created_at"),
      supabase.from("product_purchase_notifications").select("customer_email, product, plan, amount_cents, currency, created_at"),
      supabase.rpc("admin_user_activity"),
      supabase.from("academy_progress").select("user_id, course_id, completed_at, created_at"),
      supabase.from("academy_certificates").select("user_id, issued_at"),
      supabase.from("business_members").select("user_id, email, business_account_id, status"),
      supabase.from("partners").select("user_id, is_active"),
    ]);

    // ---- Activity (last sign-in) ----
    setActivityAvailable(!activityError);
    const signIn: Record<string, string | null> = {};
    ((activity as any[]) || []).forEach((row) => { signIn[row.user_id] = row.last_sign_in_at; });
    setLastSignIn(signIn);

    // ---- Academy activity ----
    const aAgg: Record<string, { courses: number; completed: number; lastAt: string | null }> = {};
    ((progress as any[]) || []).forEach((row) => {
      const b = aAgg[row.user_id] || { courses: 0, completed: 0, lastAt: null };
      b.courses += 1;
      if (row.completed_at) b.completed += 1;
      const stamp = row.completed_at || row.created_at;
      if (stamp && (!b.lastAt || new Date(stamp) > new Date(b.lastAt))) b.lastAt = stamp;
      aAgg[row.user_id] = b;
    });
    setAcademyAgg(aAgg);

    const cCounts: Record<string, number> = {};
    ((certs as any[]) || []).forEach((row) => { cCounts[row.user_id] = (cCounts[row.user_id] || 0) + 1; });
    setCertCounts(cCounts);

    const pAgg: Record<string, { paid: number; pending: number; lastAt: string | null; annualPass: boolean }> = {};
    ((acad as any[]) || []).forEach((row) => {
      const b = pAgg[row.user_id] || { paid: 0, pending: 0, lastAt: null, annualPass: false };
      if (row.status === "paid") b.paid += 1; else b.pending += 1;
      if (String(row.course_slug || "").includes("annual")) b.annualPass = true;
      const stamp = row.paid_at || row.created_at;
      if (stamp && (!b.lastAt || new Date(stamp) > new Date(b.lastAt))) b.lastAt = stamp;
      pAgg[row.user_id] = b;
    });
    setPurchaseAgg(pAgg);

    const bMap: Record<string, string> = {};
    ((bmembers as any[]) || []).forEach((row) => {
      if (row.email) bMap[String(row.email).toLowerCase()] = row.business_account_id;
    });
    setBusinessByEmail(bMap);

    const partnerMap: Record<string, string> = {};
    ((partnerRows as any[]) || []).forEach((row) => {
      if (row.user_id) partnerMap[row.user_id] = row.is_active ? "active" : "inactive";
    });
    setPartnerByUserId(partnerMap);

    setProfiles((p || []) as Profile[]);

    const roleMap: Record<string, string[]> = {};
    (r || []).forEach((row: any) => {
      if (!roleMap[row.user_id]) roleMap[row.user_id] = [];
      roleMap[row.user_id].push(row.role);
    });
    setUserRoles(roleMap);

    // ---- Revenue aggregation (Academy purchases + product purchases) ----
    const rev: Record<string, RevenueEntry> = {};
    const bucket = (key: string | null | undefined): RevenueEntry | null => {
      if (!key) return null;
      if (!rev[key]) rev[key] = { total: 0, currency: "EUR", items: [] };
      return rev[key];
    };
    (acad || []).forEach((row: any) => {
      const b = bucket(row.user_id);
      if (!b) return;
      const paid = row.status === "paid";
      b.items.push({
        source: "academy",
        label: row.course_slug,
        amountCents: row.amount_cents || 0,
        currency: (row.currency || "EUR").toUpperCase(),
        status: row.status,
        date: row.paid_at || row.created_at,
      });
      if (paid) { b.total += row.amount_cents || 0; b.currency = (row.currency || "EUR").toUpperCase(); }
    });
    (prod || []).forEach((row: any) => {
      const b = bucket(String(row.customer_email || "").toLowerCase());
      if (!b) return;
      b.items.push({
        source: "product",
        label: [row.product, row.plan].filter(Boolean).join(" · "),
        amountCents: row.amount_cents || 0,
        currency: (row.currency || "EUR").toUpperCase(),
        status: "paid",
        date: row.created_at,
      });
      b.total += row.amount_cents || 0;
      b.currency = (row.currency || "EUR").toUpperCase();
    });
    setRevenue(rev);

    const counts: Record<string, number> = {};
    (logs || []).forEach((row: any) => {
      const key = row.recipient_user_id || row.recipient_email;
      if (key) counts[key] = (counts[key] || 0) + 1;
    });
    setUpsellCounts(counts);
    const ids = new Set<string>();
    const emails = new Set<string>();
    const meta: Record<string, any> = {};
    (pa || []).forEach((row: any) => {
      if (row.user_id) ids.add(row.user_id);
      if (row.email) emails.add(String(row.email).toLowerCase());
      const key = row.user_id || String(row.email || "").toLowerCase();
      // keep the most recent (first due to order desc)
      if (key && !meta[key]) meta[key] = { status: row.status, partner_type: row.partner_type, company_name: row.company_name, created_at: row.created_at };
    });
    setPartnerApplicantIds(ids);
    setPartnerApplicantEmails(emails);
    setPartnerAppMeta(meta);
    setLoading(false);
  };

  /** Combined revenue for a profile: academy (by user_id) + product purchases (by email). */
  const revenueFor = (p: Profile): RevenueEntry => {
    const a = revenue[p.user_id];
    const b = revenue[(p.email || "").toLowerCase()];
    if (!a && !b) return EMPTY_REVENUE;
    return {
      total: (a?.total || 0) + (b?.total || 0),
      currency: a?.currency || b?.currency || "EUR",
      items: [...(a?.items || []), ...(b?.items || [])].sort(
        (x, y) => new Date(y.date || 0).getTime() - new Date(x.date || 0).getTime(),
      ),
    };
  };

  const inWindow = (iso: string | null | undefined, from: Date, to: Date) => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return t >= from.getTime() && t <= to.getTime();
  };

  /** Records an export in the admin audit trail (metadata only — never the dataset). */
  const logExport = async (detail: string) => {
    try {
      await supabase.rpc("log_admin_access_event", {
        _target_email: user?.email || "",
        _action: "user_export",
        _detail: detail,
        _previous: null,
        _new: null,
      } as any);
    } catch { /* audit logging is best-effort */ }
  };

  const handleConfiguredExport = (
    rows: Record<string, string | number>[],
    meta: { count: number; scope: ExportScope; range: string; fields: number },
    format: "csv" | "xlsx",
  ) => {
    if (!rows.length) { toast.error("No users match the selected export criteria."); return; }
    const name = `worldaml-users-${new Date().toISOString().slice(0, 10)}`;
    if (format === "csv") exportRowsAsCsv(rows, name);
    else exportRowsAsXlsx(rows, name);
    toast.success(`Exported ${rows.length} users (${meta.fields} fields)`);
    logExport(`scope=${meta.scope}; range=${meta.range}; users=${meta.count}; fields=${meta.fields}; format=${format}`);
    setExportOpen(false);
  };

  /** Quick export honouring the current search, tab filters, segments and sorting. */
  const exportCurrentView = () => {
    const list = visibleUsers;
    if (!list.length) { toast.error("Nothing to export in the current view."); return; }
    const rows = list.map((u) => ({
      full_name: u.name,
      email: u.email,
      company_name: u.company,
      company_domain: u.domain,
      country: u.country,
      job_title: u.jobTitle,
      user_type: u.types.map((t) => USER_TYPE_LABELS[t]).join("|"),
      status: u.status,
      tier: u.tier,
      roles: (u.roles.length ? u.roles : ["user"]).join("|"),
      registered_at: u.registeredAt,
      account_age_days: u.accountAgeDays ?? "",
      last_activity: u.lastActivityAt || "",
      days_inactive: u.daysInactive ?? "",
      revenue_eur: (u.revenueCents / 100).toFixed(2),
      transactions: u.transactions,
      signup_source: u.source,
    }));
    exportRowsAsCsv(rows, `worldaml-users-current-view-${new Date().toISOString().slice(0, 10)}`);
    toast.success(`Exported ${rows.length} users from the current view`);
    logExport(`scope=current_view; users=${rows.length}; format=csv`);
  };





  useEffect(() => { fetchData(); }, []);

  const updateStatus = async (profileId: string, newStatus: string) => {
    setActionLoading(profileId);
    const { error } = await supabase.from("profiles").update({ status: newStatus }).eq("id", profileId);
    if (error) toast.error("Failed to update");
    else {
      toast.success(`User ${newStatus}`);
      setProfiles(prev => prev.map(p => p.id === profileId ? { ...p, status: newStatus } : p));
    }
    setActionLoading(null);
  };

  const toggleRole = async (userId: string, role: string) => {
    setActionLoading(userId);
    const hasRole = userRoles[userId]?.includes(role);
    if (hasRole) {
      await supabase.from("user_roles").delete().eq("user_id", userId).eq("role", role as any);
      setUserRoles(prev => ({ ...prev, [userId]: (prev[userId] || []).filter(r => r !== role) }));
      toast.success(`Removed ${role} role`);
    } else {
      await supabase.from("user_roles").insert({ user_id: userId, role: role as any });
      setUserRoles(prev => ({ ...prev, [userId]: [...(prev[userId] || []), role] }));
      toast.success(`Added ${role} role`);
    }
    setActionLoading(null);
  };

  const openGrantDialog = (profile: Profile) => {
    setSelectedRegulator(profile.regulator || "");
    setGrantDialog({ open: true, profile });
  };

  const confirmGrantSuiteAccess = async () => {
    const profile = grantDialog.profile;
    if (!profile?.email) return;
    if (!selectedRegulator) {
      toast.error("Please select a reporting regulator");
      return;
    }

    setActionLoading(profile.id);
    const grant = (acknowledge: boolean) =>
      supabase.rpc("admin_grant_suite_access", {
        target_email: profile.email,
        target_regulator: selectedRegulator,
        acknowledge_unverified: acknowledge,
      });
    let { error } = await grant(false);
    if (error?.message?.includes("EMAIL_NOT_VERIFIED")) {
      // The account has never proven it controls this mailbox.
      const ok = window.confirm(
        `${profile.email} has not verified this email address, so the account may not belong to the person you expect.\n\nGrant Suite access only if you have confirmed the account holder yourself.`,
      );
      if (!ok) {
        setActionLoading(null);
        return;
      }
      ({ error } = await grant(true));
    }
    if (error) toast.error(error.message);
    else {
      toast.success("Suite access granted with regulator assigned");
      setProfiles(prev => prev.map(p =>
        p.id === profile.id
          ? { ...p, subscription_tier: "suite", suite_access_granted_at: new Date().toISOString(), regulator: selectedRegulator }
          : p
      ));
    }
    setActionLoading(null);
    setGrantDialog({ open: false, profile: null });
  };

  const toggleMarketingConsent = async (profile: Profile, optIn: boolean) => {
    setActionLoading(profile.id);
    const now = new Date().toISOString();
    const patch = optIn
      ? { marketing_consent: true, marketing_consent_at: now, marketing_opt_out_at: null }
      : { marketing_consent: false, marketing_opt_out_at: now };
    const { error } = await supabase.from("profiles").update(patch as any).eq("id", profile.id);
    if (error) toast.error(error.message);
    else {
      toast.success(optIn ? "Marketing consent recorded" : "Marketing opt-out recorded");
      setProfiles(prev => prev.map(p => p.id === profile.id ? { ...p, ...patch } as Profile : p));
    }
    setActionLoading(null);
  };

  const revokeSuiteAccess = async (email: string, profileId: string) => {
    setActionLoading(profileId);
    const { error } = await supabase.rpc("admin_revoke_suite_access", { target_email: email });
    if (error) toast.error(error.message);
    else {
      toast.success("Suite access revoked");
      setProfiles(prev => prev.map(p => p.id === profileId ? { ...p, subscription_tier: "free", suite_access_granted_at: null } : p));
    }
    setActionLoading(null);
  };

  const updateRegulator = async (profileId: string, regulator: string) => {
    setActionLoading(profileId);
    const { error } = await supabase.from("profiles").update({ regulator }).eq("id", profileId);
    if (error) toast.error("Failed to update regulator");
    else {
      toast.success(`Regulator updated to ${REGULATORY_PROFILES[regulator]?.shortName || regulator}`);
      setProfiles(prev => prev.map(p => p.id === profileId ? { ...p, regulator } : p));
    }
    setActionLoading(null);
  };

  const isSuiteUser = (p: Profile) => p.subscription_tier === "suite" || p.subscription_tier === "enterprise";
  const isAcademyUser = (p: Profile) => p.subscription_tier === "academy";
  const isPartnerApplicant = (p: Profile) =>
    (p.user_id && partnerApplicantIds.has(p.user_id)) ||
    (p.email && partnerApplicantEmails.has(p.email.toLowerCase()));
  const nonAcademyProfiles = profiles.filter(p => !isAcademyUser(p));
  const partnerApplicants = nonAcademyProfiles.filter(isPartnerApplicant);
  const nonPartnerProfiles = nonAcademyProfiles.filter(p => !isPartnerApplicant(p));
  const suiteUsers = nonPartnerProfiles.filter(isSuiteUser);
  const regularUsers = nonPartnerProfiles.filter(p => !isSuiteUser(p));
  const academyUsers = profiles.filter(isAcademyUser);

  const allSources = Array.from(
    new Set(profiles.map(p => p.signup_source).filter(Boolean) as string[])
  ).sort();

  // ---- Enrichment: account age, activity, user types, lifecycle, domains ----
  const enrichedById = useMemo(() => {
    const inputs = {
      roles: userRoles,
      revenue: revenueFor,
      lastSignIn,
      academy: academyAgg,
      certificates: certCounts,
      purchases: purchaseAgg,
      businessByEmail,
      partnerByUserId,
      isPartnerApplicant: (p: any) => !!isPartnerApplicant(p),
    };
    const map: Record<string, EnrichedUser> = {};
    profiles.forEach((p) => { map[p.id] = enrichUser(p, inputs); });
    return map;
  }, [profiles, userRoles, revenue, lastSignIn, academyAgg, certCounts, purchaseAgg, businessByEmail, partnerByUserId, partnerApplicantIds, partnerApplicantEmails]);

  const enrich = (p: Profile): EnrichedUser | undefined => enrichedById[p.id];
  const enrichList = (list: Profile[]) => list.map((p) => enrichedById[p.id]).filter(Boolean) as EnrichedUser[];

  const applyFilters = (list: Profile[]) => {
    const base = list.filter(p => {
      const matchStatus = statusFilter === "all" || p.status === statusFilter;
      const matchSource =
        sourceFilter === "all" ||
        (sourceFilter === "unknown" ? !p.signup_source : p.signup_source === sourceFilter);
      const q = search.toLowerCase();
      const e = enrichedById[p.id];
      const matchSearch =
        !q ||
        (p.full_name || "").toLowerCase().includes(q) ||
        (p.email || "").toLowerCase().includes(q) ||
        (p.company_name || "").toLowerCase().includes(q) ||
        (e?.domain || "").includes(q) ||
        (p.signup_source || "").toLowerCase().includes(q);
      return matchStatus && matchSource && matchSearch;
    });
    const intel = applyIntelFilters(enrichList(base), intelFilters);
    return sortUsers(intel, sortKey, sortDir).map((u) => u.p as Profile);
  };

  // ---- Business categories (a user can belong to several; never duplicated) ----
  const typesOf = (p: Profile) => enrichedById[p.id]?.types || [];
  const academyCategory = profiles.filter((p) => typesOf(p).includes("academy"));
  const businessCategory = profiles.filter((p) => typesOf(p).includes("business"));
  const partnerCategory = profiles.filter((p) => typesOf(p).includes("partner"));
  const suiteCategory = profiles.filter((p) => typesOf(p).includes("suite"));

  const freeLearnerCategory = profiles.filter((p) => isFreeLearner(typesOf(p), p.email, purchaseAgg[p.user_id]?.paid || 0));
  const freeLearnerIds = new Set(freeLearnerCategory.map((p) => p.id));
  const corporateCategory = profiles.filter((p) => !freeLearnerIds.has(p.id));

  const tabList = (tab: string): Profile[] =>
    tab === "corporate" ? corporateCategory
    : tab === "learners" ? freeLearnerCategory
    : tab === "academy" ? academyCategory
      : tab === "business" ? businessCategory
        : tab === "partners" ? partnerCategory
          : tab === "suite" ? suiteCategory
            : profiles;

  const visibleUsers = enrichList(applyFilters(tabList(activeTab)));
  const allIntelUsers = enrichList(profiles);

  const selectedUsers = visibleUsers.filter((u) => selectedIds.has(u.id));


  const statusBadge = (s: string) => {
    if (s === "approved") return <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">Approved</Badge>;
    if (s === "rejected") return <Badge className="bg-red-50 text-red-700 border-red-200">Rejected</Badge>;
    return <Badge className="bg-amber-50 text-amber-700 border-amber-200">Pending</Badge>;
  };

  const tierBadge = (tier: string) => {
    if (tier === "enterprise") return <Badge className="bg-violet-50 text-violet-700 border-violet-200">Enterprise</Badge>;
    if (tier === "suite") return <Badge className="bg-blue-50 text-blue-700 border-blue-200">Suite</Badge>;
    if (tier === "academy") return <Badge className="bg-cyan-50 text-cyan-700 border-cyan-200">Academy</Badge>;
    return <Badge variant="outline" className="text-xs text-muted-foreground">Free</Badge>;
  };

  const sourceBadge = (p: Profile) => {
    if (!p.signup_source) return <span className="text-xs text-muted-foreground">—</span>;
    const utm = p.signup_utm || {};
    const campaign = utm.utm_campaign || utm.utm_medium;
    const title = [
      p.signup_landing_path && `Landing: ${p.signup_landing_path}`,
      p.signup_referrer && `Referrer: ${p.signup_referrer}`,
      Object.keys(utm).length && `UTM: ${JSON.stringify(utm)}`,
    ].filter(Boolean).join("\n");
    return (
      <div className="flex flex-col gap-0.5" title={title}>
        <Badge variant="outline" className="text-xs font-medium bg-teal-50 text-teal-700 border-teal-200 w-fit">
          {p.signup_source}
        </Badge>
        {campaign && <span className="text-[10px] text-muted-foreground truncate max-w-[120px]">{campaign}</span>}
      </div>
    );
  };

  const regulatorBadge = (reg: string | null) => {
    if (!reg) return <span className="text-xs text-muted-foreground">—</span>;
    const profile = REGULATORY_PROFILES[reg];
    return (
      <Badge variant="outline" className="text-xs font-medium bg-primary/5 text-primary border-primary/20">
        <Shield className="w-2.5 h-2.5 mr-1" />
        {profile?.shortName || reg}
      </Badge>
    );
  };


  const extraCols = COLUMN_DEFS.filter((c) => c.optional && columns.includes(c.id));

  const extraCell = (id: string, u?: EnrichedUser) => {
    if (!u) return "—";
    switch (id) {
      case "user_type": {
        const visible = u.types.filter((t) => t !== "platform");
        const tone: Record<string, string> = {
          academy: "bg-cyan-50 text-cyan-700 border-cyan-200",
          business: "bg-indigo-50 text-indigo-700 border-indigo-200",
          partner: "bg-amber-50 text-amber-700 border-amber-200",
          suite: "bg-blue-50 text-blue-700 border-blue-200",
        };
        return (
          <div className="flex flex-wrap gap-1">
            {visible.map((t) => (
              <Badge key={t} variant="outline" className={`text-[10px] ${tone[t] || ""}`}>{USER_TYPE_LABELS[t]}</Badge>
            ))}
            {!visible.length && <span className="text-xs text-muted-foreground">No portal access</span>}
          </div>
        );
      }

      case "account_age": return formatAge(u.accountAgeDays);
      case "last_activity": return formatDate(u.lastActivityAt);
      case "days_inactive": return u.daysInactive == null ? "—" : `${u.daysInactive}d`;
      case "country": return u.country || "—";
      case "job_title": return u.jobTitle || "—";
      case "domain": return u.domain || "—";
      case "transactions": return u.transactions;
      case "academy": return `${u.academyCourses} course(s) · ${u.certificates} cert.`;
      case "business": return u.businessOrg ? "Yes" : "—";
      case "partner": return u.partnerStatus || "—";
      case "lifecycle": return LIFECYCLE_LABELS[u.lifecycle] || u.lifecycle;
      default: return "—";
    }
  };

  const renderTable = (list: Profile[], showSuiteActions: boolean) => {
    const filtered = applyFilters(list);
    const toggleSelect = (id: string) => setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
    const allSelected = filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id));
    return (
      <div className="bg-card rounded-xl border border-border">
        <div className="max-h-[70vh] overflow-auto rounded-xl">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="sticky top-0 z-20">
              <tr className="bg-muted/95 backdrop-blur supports-[backdrop-filter]:bg-muted/80">
                <th className="w-8 border-b border-border px-3 py-2.5">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(v) => setSelectedIds(v ? new Set(filtered.map((p) => p.id)) : new Set())}
                    aria-label="Select all users in view"
                  />
                </th>
                {["User", "Company", "Revenue", "Status", "Tier", "Source", "Regulator", "Roles", "Registered",
                  ...extraCols.map((c) => c.label), "Actions"].map(h => (
                  <th key={h} className={`border-b border-border px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap ${h === "Actions" ? "text-right" : "text-left"}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map(p => (
                <tr key={p.id} className={`transition-colors hover:bg-muted/30 ${selectedIds.has(p.id) ? "bg-primary/5" : ""}`}>
                <td className="px-3 py-4">
                  <Checkbox checked={selectedIds.has(p.id)} onCheckedChange={() => toggleSelect(p.id)} aria-label="Select user" />
                </td>

                <td className="px-4 py-4">
                  <button className="text-left" onClick={() => setDetailProfile(p)}>
                    <div className="text-sm font-semibold text-foreground hover:text-primary hover:underline">{p.full_name || "—"}</div>
                    <div className="text-xs text-muted-foreground">{p.email}</div>
                  </button>
                  {p.marketing_opt_out_at && (
                    <Badge variant="outline" className="mt-1 rounded-full border-destructive/30 px-1.5 py-0 text-[10px] font-normal text-destructive">Marketing opt-out</Badge>
                  )}
                </td>
                <td className="px-4 py-4 text-xs text-muted-foreground">{p.company_name || "—"}</td>

                <td className="px-4 py-4">
                  {(() => {
                    const rv = revenueFor(p);
                    return (
                      <button className="text-left" onClick={() => setDetailProfile(p)}>
                        <div className={`text-sm font-semibold tabular-nums ${rv.total > 0 ? "text-foreground" : "text-muted-foreground"}`}>
                          {formatMoney(rv.total, rv.currency)}
                        </div>
                        <div className="text-[10px] text-muted-foreground">{rv.items.length} txn</div>
                      </button>
                    );
                  })()}
                </td>

                <td className="px-4 py-4">{statusBadge(p.status)}</td>
                <td className="px-4 py-4">{tierBadge(p.subscription_tier)}</td>
                <td className="px-4 py-4">{sourceBadge(p)}</td>

                <td className="px-4 py-4">
                  {isSuiteUser(p) ? (
                    <Select
                      value={p.regulator || ""}
                      onValueChange={(v) => updateRegulator(p.id, v)}
                    >
                      <SelectTrigger className="h-7 w-28 text-xs border-dashed">
                        <SelectValue placeholder="Assign…">
                          {p.regulator ? REGULATORY_PROFILES[p.regulator]?.shortName || p.regulator : "Assign…"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {REGULATOR_OPTIONS.map(r => (
                          <SelectItem key={r.id} value={r.id}>
                            <span className="font-medium">{r.label}</span>
                            <span className="text-muted-foreground ml-1">({r.country})</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : regulatorBadge(p.regulator)}
                </td>
                <td className="px-4 py-4">
                  <div className="flex gap-1 flex-wrap">
                    {(userRoles[p.user_id] || []).map(r => <Badge key={r} variant="outline" className="rounded-full px-1.5 py-0 text-[10px] font-normal">{r}</Badge>)}
                    {!(userRoles[p.user_id] || []).length && <span className="text-xs text-muted-foreground">user</span>}
                  </div>
                </td>
                <td className="px-4 py-4 text-xs text-muted-foreground whitespace-nowrap">{new Date(p.created_at).toLocaleDateString()}</td>
                {extraCols.map((c) => (
                  <td key={c.id} className="px-4 py-4 text-xs text-muted-foreground whitespace-nowrap">{extraCell(c.id, enrich(p))}</td>
                ))}
                <td className="px-4 py-4">
                  <div className="flex items-center justify-end gap-1">
                    {p.status !== "approved" ? (
                      <Button size="sm" variant="outline" className="h-7 text-xs text-emerald-600" onClick={() => updateStatus(p.id, "approved")} disabled={actionLoading === p.id}>
                        <ShieldCheck className="w-3.5 h-3.5 mr-1" />Approve
                      </Button>
                    ) : p.email && (() => {
                      const el = evaluateEligibility(p);
                      return (
                        <Button
                          size="sm"
                          variant="outline"
                          className={`h-7 text-xs ${el.eligible ? "text-teal-600" : "text-muted-foreground"}`}
                          onClick={() => { setUpsellTemplate("suite-upsell"); setUpsellData(undefined); setUpsellDialog({ open: true, profile: p }); }}
                          disabled={!el.eligible}
                          title={el.eligible ? `Basis: ${REASON_LABELS[el.reason]}` : `Blocked: ${REASON_LABELS[el.reason]}`}
                        >
                          <Send className="w-3.5 h-3.5 mr-1" />Upsell
                        </Button>
                      );
                    })()}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="More actions">
                          <MoreHorizontal className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56 bg-popover z-50">
                        <DropdownMenuItem onClick={() => setDetailProfile(p)}>
                          <FileText className="w-3.5 h-3.5 mr-2" />View user 360°
                        </DropdownMenuItem>
                        {p.status === "approved" && p.email && (
                          <DropdownMenuItem
                            disabled={!evaluateEligibility(p).eligible}
                            onClick={() => { setUpsellTemplate("suite-upsell"); setUpsellData(undefined); setUpsellDialog({ open: true, profile: p }); }}
                          >
                            <Send className="w-3.5 h-3.5 mr-2" />Send upsell
                          </DropdownMenuItem>
                        )}
                        {p.status !== "approved" && (
                          <DropdownMenuItem onClick={() => updateStatus(p.id, "approved")}>
                            <ShieldCheck className="w-3.5 h-3.5 mr-2" />Approve
                          </DropdownMenuItem>
                        )}
                        {p.status !== "rejected" && (
                          <DropdownMenuItem className="text-destructive" onClick={() => updateStatus(p.id, "rejected")}>
                            <ShieldX className="w-3.5 h-3.5 mr-2" />Reject
                          </DropdownMenuItem>
                        )}
                        {p.user_id !== user?.id && (
                          <DropdownMenuItem onClick={() => toggleRole(p.user_id, "admin")}>
                            <Shield className="w-3.5 h-3.5 mr-2" />{userRoles[p.user_id]?.includes("admin") ? "Remove admin" : "Make admin"}
                          </DropdownMenuItem>
                        )}
                        {showSuiteActions && isSuiteUser(p) && p.email && (
                          <DropdownMenuItem className="text-destructive" onClick={() => revokeSuiteAccess(p.email!, p.id)}>
                            <UserMinus className="w-3.5 h-3.5 mr-2" />Revoke Suite access
                          </DropdownMenuItem>
                        )}
                        {!showSuiteActions && !isSuiteUser(p) && p.email && (
                          <DropdownMenuItem onClick={() => openGrantDialog(p)}>
                            <KeyRound className="w-3.5 h-3.5 mr-2" />Grant Suite access
                          </DropdownMenuItem>
                        )}
                        {p.email && (upsellCounts[p.user_id] || upsellCounts[p.email] || 0) > 0 && (
                          <DropdownMenuItem onClick={() => openHistory(p)}>
                            <History className="w-3.5 h-3.5 mr-2" />
                            Upsell history ({upsellCounts[p.user_id] || upsellCounts[p.email] || 0})
                          </DropdownMenuItem>
                        )}
                        {p.email && (
                          p.marketing_opt_out_at ? (
                            <DropdownMenuItem onClick={() => toggleMarketingConsent(p, true)}>
                              Marketing: opted out · re-enable
                            </DropdownMenuItem>
                          ) : p.marketing_consent ? (
                            <DropdownMenuItem onClick={() => toggleMarketingConsent(p, false)}>
                              Marketing: opted in · opt out
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onClick={() => toggleMarketingConsent(p, true)}>
                              Record marketing opt-in
                            </DropdownMenuItem>
                          )
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </td>
              </tr>
            ))}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && <div className="text-center py-8 text-sm text-muted-foreground">No users found.</div>}
      </div>
    );

  };

  const renderPartnerApplicantsTable = (list: Profile[]) => (
    <div className="overflow-x-auto border border-border rounded-lg">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="text-left px-3 py-2 font-medium">User</th>
            <th className="text-left px-3 py-2 font-medium">Company</th>
            <th className="text-left px-3 py-2 font-medium">Partner type</th>
            <th className="text-left px-3 py-2 font-medium">Application status</th>
            <th className="text-left px-3 py-2 font-medium">Account</th>
            <th className="text-left px-3 py-2 font-medium">Applied</th>
            <th className="text-right px-3 py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {list.map(p => {
            const key = p.user_id || (p.email || "").toLowerCase();
            const meta = partnerAppMeta[key];
            const appStatus = meta?.status || "pending";
            const appBadge =
              appStatus === "approved" ? <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">Approved</Badge>
              : appStatus === "rejected" ? <Badge className="bg-red-50 text-red-700 border-red-200">Rejected</Badge>
              : <Badge className="bg-amber-50 text-amber-700 border-amber-200">Pending</Badge>;
            return (
              <tr key={p.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <div className="font-medium text-foreground">{p.full_name || "—"}</div>
                  <div className="text-xs text-muted-foreground">{p.email}</div>
                </td>
                <td className="px-3 py-2">{meta?.company_name || p.company_name || "—"}</td>
                <td className="px-3 py-2 capitalize">{meta?.partner_type || "—"}</td>
                <td className="px-3 py-2">{appBadge}</td>
                <td className="px-3 py-2">{statusBadge(p.status)}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  {meta?.created_at ? new Date(meta.created_at).toLocaleDateString() : "—"}
                </td>
                <td className="px-3 py-2 text-right">
                  <Link to="/admin/partners" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    Review <ExternalLink className="w-3 h-3" />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {list.length === 0 && <div className="text-center py-8 text-sm text-muted-foreground">No partner applicants match the current filters.</div>}
    </div>
  );

  const selectedProfile = REGULATORY_PROFILES[selectedRegulator];

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-foreground">User Management</h1>
          <p className="text-xs text-muted-foreground">
            {profiles.length} users · {academyCategory.length} academy · {businessCategory.length} business · {partnerCategory.length} partners (managed in <Link to="/admin/partners" className="text-primary hover:underline">Partner Program</Link>) · {suiteCategory.length} suite
          </p>

        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={exportCurrentView}>
            <Table2 className="w-3.5 h-3.5 mr-1" /> Export current view
          </Button>
          <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}>
            <Download className="w-3.5 h-3.5 mr-1" /> Export users
          </Button>
        </div>

      </div>

      <UserIntelSummary
        users={allIntelUsers}
        onDomainClick={(d) => setIntelFilters({
          ...intelFilters,
          conditions: [...intelFilters.conditions, { ...newCondition("domain"), value: [d] }],
        })}
      />

      <div className="space-y-2">
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 w-4 h-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by name, email, company or domain…"
              className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            {search && (
              <button onClick={() => setSearch("")} aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-10 w-[140px] text-sm"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-popover z-50">
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sourceFilter} onValueChange={setSourceFilter}>
              <SelectTrigger className="h-10 w-[160px] text-sm"><SelectValue placeholder="Source" /></SelectTrigger>
              <SelectContent className="bg-popover z-50">
                <SelectItem value="all">All sources</SelectItem>
                <SelectItem value="unknown">Unknown</SelectItem>
                {allSources.map(s => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {(search || statusFilter !== "all" || sourceFilter !== "all" || intelFilters.conditions.length > 0) && (
              <Button variant="ghost" size="sm" className="h-10 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => { setSearch(""); setStatusFilter("all"); setSourceFilter("all"); setIntelFilters(EMPTY_FILTERS); }}>
                <X className="w-3.5 h-3.5 mr-1" /> Clear all filters
              </Button>
            )}
          </div>
        </div>

        <UserIntelFilters
          filters={intelFilters}
          onFilters={setIntelFilters}
          users={allIntelUsers}
          matchCount={visibleUsers.length}
          columns={columns}
          onColumns={(c) => { setColumns(c); persistColumns(c); }}
          sortKey={sortKey}
          sortDir={sortDir}
          onSort={(k, d) => { setSortKey(k); setSortDir(d); }}
          savedSegments={savedSegments}
          onSaveSegment={(name) => setSavedSegments(saveSegmentFn(name, intelFilters))}
          onDeleteSegment={(id) => setSavedSegments(deleteSegmentFn(id))}
        />
      </div>


      {!activityAvailable && (
        <p className="text-xs text-amber-700">Last activity data is unavailable right now — activity filters may be empty.</p>
      )}

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
      ) : (
        <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v); setSelectedIds(new Set()); }} className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="corporate">Corporate &amp; Leads ({corporateCategory.length})</TabsTrigger>
            <TabsTrigger value="learners">Free Learners ({freeLearnerCategory.length})</TabsTrigger>
            <TabsTrigger value="business">Business ({businessCategory.length})</TabsTrigger>
            <TabsTrigger value="partners" className="gap-1.5">
              <Handshake className="w-3.5 h-3.5" />
              Partners ({partnerCategory.length})
            </TabsTrigger>
            <TabsTrigger value="suite">Suite Users ({suiteCategory.length})</TabsTrigger>
            <TabsTrigger value="academy">All Academy ({academyCategory.length})</TabsTrigger>
            <TabsTrigger value="all">All Users ({profiles.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="corporate">
            <div className="mb-3 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              Business, Suite and Partner accounts, paying learners, and Academy learners on company email (possible leads). Free learners on personal email are in the Free Learners tab.
            </div>
            {renderTable(corporateCategory, false)}
          </TabsContent>
          <TabsContent value="learners">
            <div className="mb-3 flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <span>Academy-only accounts on personal email with no paid purchase.</span>
              <Link to="/academy-admin/signups" className="inline-flex items-center gap-1 text-primary hover:underline">
                Open Learner Signups <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
            {renderTable(freeLearnerCategory, false)}
          </TabsContent>
          <TabsContent value="all">{renderTable(profiles, false)}</TabsContent>
          <TabsContent value="academy">{renderTable(academyCategory, false)}</TabsContent>
          <TabsContent value="business">{renderTable(businessCategory, false)}</TabsContent>
          <TabsContent value="partners">
            <div className="mb-3 flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <span>Users with a partner relationship. Applications, approvals and partner records stay in the Partner Program workspace.</span>
              <Link to="/admin/partners" className="inline-flex items-center gap-1 text-primary hover:underline">
                Open Partner Program <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
            {renderTable(partnerCategory, false)}
          </TabsContent>
          <TabsContent value="suite">{renderTable(suiteCategory, true)}</TabsContent>

        </Tabs>
      )}


      {/* Grant Suite Access Dialog */}
      <Dialog open={grantDialog.open} onOpenChange={(open) => !open && setGrantDialog({ open: false, profile: null })}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-primary" />
              Grant Suite Access
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="p-3 bg-muted/30 rounded-lg border border-border">
              <p className="text-sm font-medium">{grantDialog.profile?.full_name || "—"}</p>
              <p className="text-xs text-muted-foreground">{grantDialog.profile?.email}</p>
              {grantDialog.profile?.company_name && (
                <p className="text-xs text-muted-foreground">{grantDialog.profile.company_name}</p>
              )}
            </div>

            <div>
              <label className="text-sm font-medium mb-1.5 block">
                Reporting Regulator <span className="text-destructive">*</span>
              </label>
              <p className="text-xs text-muted-foreground mb-2">
                Select the regulator this customer reports to. This will determine their reporting obligations, alert rules, and risk framework.
              </p>
              <Select value={selectedRegulator} onValueChange={setSelectedRegulator}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue placeholder="Select regulator…" />
                </SelectTrigger>
                <SelectContent>
                  {REGULATOR_OPTIONS.map(r => (
                    <SelectItem key={r.id} value={r.id}>
                      <span className="font-medium">{r.label}</span>
                      <span className="text-muted-foreground ml-1.5">({r.country})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {selectedProfile && (
              <div className="p-3 bg-muted/20 border border-border rounded-lg space-y-2 animate-fade-in">
                <p className="text-xs font-medium text-foreground">{selectedProfile.name}</p>
                <p className="text-[10px] text-muted-foreground">{selectedProfile.legislation}</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {selectedProfile.reportingObligations.map(ob => (
                    <span key={ob.code} className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 font-medium">
                      <FileText className="w-2.5 h-2.5" /> {ob.code}
                      {ob.threshold && <span className="text-muted-foreground">({ob.threshold})</span>}
                    </span>
                  ))}
                </div>
                <div className="mt-2">
                  <p className="text-[10px] font-medium text-muted-foreground mb-1">Will be configured:</p>
                  <ul className="text-[10px] text-muted-foreground space-y-0.5">
                    <li>• {selectedProfile.baselineRules.length} monitoring alert rules</li>
                    <li>• {selectedProfile.reportingObligations.length} reporting obligations</li>
                    <li>• Risk weights: Country {selectedProfile.riskWeights.countryRisk}%, Screening {selectedProfile.riskWeights.screeningMatches}%, Transactions {selectedProfile.riskWeights.transactions}%</li>
                  </ul>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setGrantDialog({ open: false, profile: null })}>
              Cancel
            </Button>
            <Button size="sm" onClick={confirmGrantSuiteAccess} disabled={!selectedRegulator || actionLoading === grantDialog.profile?.id}>
              {actionLoading === grantDialog.profile?.id ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
              ) : (
                <KeyRound className="w-3.5 h-3.5 mr-1" />
              )}
              Grant Suite Access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Send Upsell Email Dialog */}
      <Dialog open={upsellDialog.open} onOpenChange={(open) => !open && setUpsellDialog({ open: false, profile: null })}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="w-4 h-4 text-teal-600" />
              Send Upsell Email
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="p-3 bg-muted/30 rounded-lg border border-border">
              <p className="text-sm font-medium">{upsellDialog.profile?.full_name || "—"}</p>
              <p className="text-xs text-muted-foreground">{upsellDialog.profile?.email}</p>
              {upsellDialog.profile?.company_name && (
                <p className="text-xs text-muted-foreground">{upsellDialog.profile.company_name}</p>
              )}
            </div>
            {upsellData ? (
              <div className="p-3 rounded-lg border border-teal-200 bg-teal-50/50 space-y-1.5">
                <p className="text-sm font-semibold text-teal-800">{upsellData.headline}</p>
                <p className="text-xs text-teal-900/80">{upsellData.intro}</p>
                <ul className="text-xs text-teal-900/80 list-disc pl-4 space-y-0.5">
                  {(upsellData.items || []).map((i: any) => (
                    <li key={i.name}>{i.name}{i.meta ? ` — ${i.meta}` : ""}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div>
                <label className="text-sm font-medium mb-1.5 block">Email Template</label>
                <Select value={upsellTemplate} onValueChange={(v: any) => setUpsellTemplate(v)}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="suite-upsell">
                      <span className="font-medium">WorldAML Suite</span>
                      <span className="text-muted-foreground ml-1.5">— Full platform upsell</span>
                    </SelectItem>
                    <SelectItem value="screening-upsell">
                      <span className="font-medium">AML Screening</span>
                      <span className="text-muted-foreground ml-1.5">— 1,900+ watchlists</span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {upsellDialog.profile && (() => {
              const el = evaluateEligibility(upsellDialog.profile);
              return el.eligible ? (
                <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50/50 text-xs text-emerald-800">
                  <strong>Eligible to receive sales outreach.</strong><br />
                  Legal basis: <span className="font-medium">{REASON_LABELS[el.reason]}</span>
                  {el.reason === "legitimate_interest" && " — approved account &gt; 30 days, not yet a Suite customer."}
                  {upsellDialog.profile.marketing_consent_at && (
                    <> · Consent recorded {new Date(upsellDialog.profile.marketing_consent_at).toLocaleDateString()}</>
                  )}
                </div>
              ) : (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50/50 text-xs text-red-800">
                  <strong>Send blocked:</strong> {REASON_LABELS[el.reason]}.
                  <br />This user does not meet the consent or legitimate-interest rules for one-to-one sales outreach.
                </div>
              );
            })()}
            <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/50 text-xs text-amber-800">
              <strong>Note:</strong> This sends a single personalised email via Resend to this user. A copy is CC'd to compliance@infocreditgroup.com and logged in the audit trail.
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setUpsellDialog({ open: false, profile: null })}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-teal-600 hover:bg-teal-700 text-white"
              onClick={sendUpsellEmail}
              disabled={upsellSending || !(upsellDialog.profile && evaluateEligibility(upsellDialog.profile).eligible)}
            >
              {upsellSending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
              ) : (
                <Send className="w-3.5 h-3.5 mr-1" />
              )}
              Send Email
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upsell Email History Dialog */}
      <Dialog open={historyDialog.open} onOpenChange={(open) => !open && setHistoryDialog({ open: false, profile: null })}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="w-4 h-4 text-primary" />
              Upsell Email History
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="p-3 bg-muted/30 rounded-lg border border-border">
              <p className="text-sm font-medium">{historyDialog.profile?.full_name || "—"}</p>
              <p className="text-xs text-muted-foreground">{historyDialog.profile?.email}</p>
            </div>
            {historyLoading ? (
              <div className="flex justify-center py-6"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
            ) : historyRows.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">No upsell emails sent to this user yet.</p>
            ) : (
              <div className="max-h-80 overflow-auto border border-border rounded-lg">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground uppercase">Template</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground uppercase">Sent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {historyRows.map(row => (
                      <tr key={row.id}>
                        <td className="px-3 py-2">
                          <Badge variant="outline" className="text-xs bg-teal-50 text-teal-700 border-teal-200">
                            {row.template_id}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          {new Date(row.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setHistoryDialog({ open: false, profile: null })}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {detailProfile && (
        <AdminUserDetailDialog
          profile={detailProfile}
          revenue={revenueFor(detailProfile)}
          roles={userRoles[detailProfile.user_id] || []}
          onClose={() => setDetailProfile(null)}
          onSendUpsell={(template, data) => {
            setUpsellTemplate(template);
            setUpsellData(data);
            setUpsellDialog({ open: true, profile: detailProfile });
          }}
        />
      )}

      <UserIntelExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        allUsers={allIntelUsers}
        filteredUsers={visibleUsers}
        selectedUsers={selectedUsers}
        onExport={handleConfiguredExport}
      />


    </div>
  );
}
