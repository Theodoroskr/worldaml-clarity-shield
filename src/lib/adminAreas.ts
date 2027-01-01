/**
 * The admin is two separate areas that share nothing on screen:
 * Business Admin (/admin) and Academy Admin (/academy-admin).
 * Every page, menu entry, metric and alert belongs to exactly one of them.
 */
import {
  Award, BarChart3, Bell, BookOpen, Briefcase, Building2, CreditCard, FileSearch, FileText,
  GitBranch, Globe, GraduationCap, Handshake, ImageIcon, Landmark, Lock, Receipt, RefreshCw,
  ScrollText, Send, Shield, ShieldCheck, Stethoscope, TrendingUp, Users,
  type LucideIcon,
} from "lucide-react";

export type AdminArea = "business" | "academy";

export interface AdminNavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  section: string;
  /** Badge is shown in red instead of amber. */
  critical?: boolean;
}

export const BUSINESS_NAV: AdminNavItem[] = [
  { label: "Dashboard", path: "/admin/dashboard", icon: Shield, section: "Overview" },
  { label: "Analytics", path: "/admin/analytics", icon: TrendingUp, section: "Overview" },
  { label: "Reports", path: "/admin/reports", icon: BarChart3, section: "Overview" },
  { label: "Notifications", path: "/admin/notifications", icon: Bell, section: "Overview" },

  { label: "Organizations", path: "/admin/organizations", icon: Building2, section: "WorldAML Suite" },
  { label: "Suite Modules", path: "/admin/suite-modules", icon: ShieldCheck, section: "WorldAML Suite" },
  { label: "Screening & Monitoring", path: "/admin/screening-product", icon: ShieldCheck, section: "WorldAML Suite" },
  { label: "Profile Enrichment Audit", path: "/admin/screening-profile-audit", icon: FileSearch, section: "WorldAML Suite" },
  { label: "Alert Rules", path: "/admin/alert-rules", icon: Bell, section: "WorldAML Suite" },
  { label: "Workflows", path: "/admin/workflows", icon: GitBranch, section: "WorldAML Suite" },
  { label: "Pricing", path: "/admin/pricing", icon: CreditCard, section: "WorldAML Suite" },

  { label: "Users", path: "/admin/users", icon: Users, section: "Users & Access" },
  { label: "Clients & Access", path: "/admin/clients-access", icon: Briefcase, section: "Users & Access" },
  { label: "Identities & Profiles", path: "/admin/identities", icon: GitBranch, section: "Users & Access" },
  { label: "Internal Access", path: "/admin/internal-access", icon: Lock, section: "Users & Access" },

  { label: "Forms & Leads", path: "/admin/forms", icon: FileText, section: "Commercial & Growth" },
  { label: "Outreach Queue", path: "/admin/outreach-queue", icon: Send, section: "Commercial & Growth" },
  { label: "Business Buyers", path: "/admin/business", icon: Building2, section: "Commercial & Growth" },
  { label: "Partners", path: "/admin/partners", icon: Handshake, section: "Commercial & Growth" },
  { label: "Partner Assets", path: "/admin/partner-assets", icon: ImageIcon, section: "Commercial & Growth" },
  { label: "Domains", path: "/admin/domains", icon: Globe, section: "Commercial & Growth" },

  { label: "Security Audit", path: "/admin/security", icon: ShieldCheck, section: "Security & Governance", critical: true },
  { label: "Two-step Sign-in", path: "/admin/two-step", icon: Lock, section: "Security & Governance" },
  { label: "Regulatory Hub", path: "/admin/regulatory", icon: Landmark, section: "Security & Governance" },
  { label: "Audit Log", path: "/admin/audit-log", icon: ScrollText, section: "Security & Governance" },
  { label: "Data Quality", path: "/admin/data-quality", icon: Stethoscope, section: "Security & Governance" },
];

export const ACADEMY_NAV: AdminNavItem[] = [
  { label: "Overview", path: "/academy-admin/dashboard", icon: GraduationCap, section: "Overview" },
  { label: "Alerts", path: "/academy-admin/notifications", icon: Bell, section: "Overview" },
  { label: "Reports", path: "/academy-admin/reports", icon: BarChart3, section: "Overview" },

  { label: "Academy Signups", path: "/academy-admin/signups", icon: Users, section: "Learners" },
  { label: "Funnel Metrics", path: "/academy-admin/funnel", icon: TrendingUp, section: "Learners" },
  { label: "Recognition & Badges", path: "/academy-admin/recognition", icon: Award, section: "Learners" },

  { label: "Purchase Status", path: "/academy-admin/purchase-status", icon: Receipt, section: "Sales", critical: true },
  { label: "Reconcile Purchases", path: "/academy-admin/reconcile-purchases", icon: RefreshCw, section: "Sales" },
  { label: "Courses & Pricing", path: "/academy-admin/courses", icon: BookOpen, section: "Sales" },
  { label: "Data Checks", path: "/academy-admin/data-checks", icon: Stethoscope, section: "Sales" },
];

export interface AdminAreaConfig {
  area: AdminArea;
  title: string;
  home: string;
  notifications: string;
  notificationSettings: string;
  nav: AdminNavItem[];
  /** Link out of the admin, at the bottom of the menu. */
  exit: { label: string; path: string };
  /** Link to the other admin area — the only connection between the two. */
  other: { label: string; path: string };
}

export const ADMIN_AREAS: Record<AdminArea, AdminAreaConfig> = {
  business: {
    area: "business",
    title: "Business Admin",
    home: "/admin/dashboard",
    notifications: "/admin/notifications",
    notificationSettings: "/admin/notification-settings",
    nav: BUSINESS_NAV,
    exit: { label: "Back to Suite", path: "/suite" },
    other: { label: "Open Academy Admin", path: "/academy-admin/dashboard" },
  },
  academy: {
    area: "academy",
    title: "Academy Admin",
    home: "/academy-admin/dashboard",
    notifications: "/academy-admin/notifications",
    notificationSettings: "/academy-admin/notification-settings",
    nav: ACADEMY_NAV,
    exit: { label: "Back to Academy", path: "/academy" },
    other: { label: "Open Business Admin", path: "/admin/dashboard" },
  },
};

/** Academy pages used to live under /admin; saved alerts and old links still point there. */
export const LEGACY_ACADEMY_ADMIN_PATHS: Record<string, string> = {
  "/admin/academy-users": "/academy-admin/signups",
  "/admin/academy-funnel": "/academy-admin/funnel",
  "/admin/purchase-status": "/academy-admin/purchase-status",
  "/admin/reconcile-purchases": "/academy-admin/reconcile-purchases",
  "/admin/recognition": "/academy-admin/recognition",
};

/** Rewrites an old Academy admin address to its current one, keeping any query or hash. */
export function resolveAdminPath<T extends string | null | undefined>(path: T): T {
  if (!path) return path;
  const cut = path.search(/[?#]/);
  const base = cut === -1 ? path : path.slice(0, cut);
  const rest = cut === -1 ? "" : path.slice(cut);
  const trimmed = base.length > 1 ? base.replace(/\/+$/, "") : base;
  const moved = LEGACY_ACADEMY_ADMIN_PATHS[trimmed];
  return (moved ? `${moved}${rest}` : path) as T;
}

/** Alert types raised by Academy checkouts and purchases. */
export const ACADEMY_EVENT_TYPES: readonly string[] = [
  "purchase_failed",
  "purchase_stale_pending",
  "purchase_reconciliation",
  "purchase_success",
];

/** Decides which admin area an alert belongs to — always exactly one. */
export function notificationArea(n: {
  event_type?: string | null;
  category?: string | null;
  nav_path?: string | null;
}): AdminArea {
  if (n.event_type && ACADEMY_EVENT_TYPES.includes(n.event_type)) return "academy";
  if ((n.category ?? "").toLowerCase() === "academy") return "academy";
  if ((resolveAdminPath(n.nav_path) ?? "").startsWith("/academy-admin")) return "academy";
  return "business";
}

/** Figures in the shared analytics feed that describe the Academy only. */
export const ACADEMY_METRIC_KEYS: readonly string[] = [
  "certificates",
  "paid_orders",
  "revenue_cents",
  "courses_started",
  "courses_completed",
  "unreconciled_purchases",
  "courses_missing_price",
];

/** Drops Academy-only figures from a key/value block shown in Business Admin. */
export function withoutAcademyMetrics<V>(data: Record<string, V>): Record<string, V> {
  return Object.fromEntries(Object.entries(data ?? {}).filter(([k]) => !ACADEMY_METRIC_KEYS.includes(k)));
}
