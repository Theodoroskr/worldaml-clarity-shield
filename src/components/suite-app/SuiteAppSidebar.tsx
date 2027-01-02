import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import {
  LayoutDashboard, Users, Shield, CreditCard, AlertTriangle,
  FileText, BarChart3, Settings, ChevronRight, Activity,
  UserCheck, Fingerprint, ClipboardList, Menu, Scale, ShieldCheck, HelpCircle, Radio,
  LogOut, ArrowLeft, Wallet, BookOpen, ListChecks, Rss, Network, CalendarClock, ShieldAlert, FileClock, Trash2, Grid3X3,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSuiteModules } from "@/hooks/useSuiteModules";

interface NavItem {
  icon: React.ElementType;
  label: string;
  path?: string;
  children?: { label: string; path: string }[];
}

const navGroups: { title?: string; items: NavItem[] }[] = [
  {
    items: [
      { icon: LayoutDashboard, label: "Dashboard", path: "/suite" },
    ],
  },
  {
    title: "Onboarding & Clients",
    items: [
      { icon: Users, label: "Customers", path: "/suite/onboarding" },
      {
        icon: ListChecks, label: "Intake",
        children: [
          { label: "Onboarding Forms", path: "/suite/onboarding-forms" },
          { label: "Submissions Inbox", path: "/suite/onboarding-submissions" },
        ],
      },
      { icon: Fingerprint, label: "IDV & Document Check", path: "/suite/idv" },
      { icon: Network, label: "Ownership & UBO", path: "/suite/ubo" },
      { icon: FileClock, label: "Documents & Expiry", path: "/suite/customer-documents" },
    ],
  },
  {
    title: "Detection & Screening",
    items: [
      {
        icon: Shield, label: "AML Screening",
        children: [
          { label: "Screening Console", path: "/suite/screening" },
          { label: "Monitored Watchlists", path: "/suite/screening/monitored" },
          { label: "Watchlist Alert Rules", path: "/suite/screening/risk-alerts" },
        ],
      },
      { icon: CreditCard, label: "Transactions", path: "/suite/transactions" },
      { icon: Activity, label: "Transaction Alert Rules", path: "/suite/monitoring" },
      {
        icon: BarChart3, label: "Risk & Reviews",
        children: [
          { label: "Risk Assessments", path: "/suite/risk-assessments" },
          { label: "Risk Scoring", path: "/suite/risk" },
          { label: "Risk Heat-Map", path: "/suite/risk-heatmap" },
          { label: "Account Risk (AML-AR)", path: "/suite/aml-ar" },
          { label: "Source of Funds", path: "/suite/source-of-funds" },
          { label: "Periodic Reviews", path: "/suite/periodic-reviews" },
        ],
      },
    ],
  },
  {
    title: "Investigations",
    items: [
      {
        icon: ClipboardList, label: "Case Management",
        children: [
          { label: "Case Queue (SLA)", path: "/suite/case-queue" },
          { label: "Cases & SAR Dossiers", path: "/suite/cases" },
        ],
      },
      { icon: ShieldAlert, label: "Enhanced DD (EDD)", path: "/suite/edd" },
    ],
  },
  {
    title: "Regulatory & Reporting",
    items: [
      { icon: Scale, label: "Regulatory Hub", path: "/suite/regulatory" },
      { icon: FileText, label: "SAR / STR Filings", path: "/suite/regulator-submissions" },
      { icon: Rss, label: "Regulatory News", path: "/suite/rss" },
    ],
  },
  {
    title: "Governance",
    items: [
      { icon: UserCheck, label: "Audit Trail", path: "/suite/audit" },
      { icon: Trash2, label: "DSAR & Retention", path: "/suite/dsar" },
      { icon: Settings, label: "Settings", path: "/suite/settings" },
      { icon: HelpCircle, label: "Help & SAR Guidance", path: "/suite/help" },
    ],
  },
];

export default function SuiteAppSidebar() {
  const { isAdmin } = useAuth();
  const [expandedItems, setExpandedItems] = useState<string[]>(() => {
    const p = window.location.pathname;
    const open = navGroups.flatMap((g) => g.items)
      .filter((it) => it.children?.some((c) => p === c.path))
      .map((it) => it.label);
    return open.length ? open : ["AML Screening", "Case Management"];
  });
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { canOpen, isLoading: modulesLoading } = useSuiteModules();
  const visibleGroups = navGroups
    .map((g) => ({
      ...g,
      items: g.items
        .map((it) => it.children ? { ...it, children: it.children.filter((c) => canOpen(c.path)) } : it)
        .filter((it) => it.children ? it.children.length > 0 : !it.path || canOpen(it.path)),
    }))
    .filter((g) => g.items.length > 0);

  const toggleExpand = (label: string) => {
    setExpandedItems((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]
    );
  };

  const isActive = (path?: string) => path ? location.pathname === path : false;

  if (collapsed) {
    return (
      <aside className="flex flex-col h-screen w-14 shrink-0 items-center py-3 gap-2 bg-sidebar border-r border-sidebar-border">
        <button
          onClick={() => setCollapsed(false)}
          className="w-8 h-8 flex items-center justify-center rounded-md transition-colors hover:bg-sidebar-accent text-sidebar-foreground/60"
        >
          <Menu className="w-4 h-4" />
        </button>
        <div className="w-7 h-7 rounded-lg bg-accent flex items-center justify-center mt-1">
          <Shield className="w-3.5 h-3.5 text-accent-foreground" />
        </div>
        <Link to="/business/billing" aria-label="Billing & Account" title="Billing & Account" className="mt-auto w-8 h-8 flex items-center justify-center rounded-md hover:bg-sidebar-accent text-sidebar-foreground/60">
          <Wallet className="w-4 h-4" />
        </Link>
      </aside>
    );
  }

  return (
    <aside className="flex flex-col h-screen w-60 shrink-0 bg-sidebar border-r border-sidebar-border">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-sidebar-border">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center">
            <Shield className="w-4 h-4 text-accent-foreground" />
          </div>
          <div>
            <div className="text-sm font-bold text-sidebar-foreground leading-none">WorldAML Suite</div>
            <div className="text-xs mt-0.5 text-sidebar-foreground/50">Enterprise</div>
          </div>
        </div>
        <button
          onClick={() => setCollapsed(true)}
          className="w-7 h-7 flex items-center justify-center rounded hover:bg-sidebar-accent transition-colors text-sidebar-foreground/60"
        >
          <Menu className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-3">
        {(modulesLoading ? [] : visibleGroups).map((group, gi) => (
          <div key={gi}>
            {group.title && (
              <div className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40">
                {group.title}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const isExpanded = expandedItems.includes(item.label);
                const hasChildren = !!item.children;
                const itemActive = isActive(item.path) || (hasChildren && item.children?.some(c => isActive(c.path)));

                return (
                  <div key={item.label}>
                    <button
                      onClick={() => hasChildren ? toggleExpand(item.label) : item.path && navigate(item.path)}
                      className={cn(
                        "flex items-center gap-2 w-full text-left px-2.5 py-2 rounded-lg text-sm font-medium transition-colors",
                        itemActive && !hasChildren
                          ? "bg-sidebar-accent text-sidebar-foreground"
                          : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                      )}
                    >
                      <item.icon className="w-4 h-4 shrink-0 opacity-70" />
                      <span className="flex-1">{item.label}</span>
                      {hasChildren && (
                        <ChevronRight className={cn("w-3.5 h-3.5 transition-transform opacity-50", isExpanded && "rotate-90")} />
                      )}
                    </button>
                    {hasChildren && isExpanded && (
                      <div className="ml-3 mt-0.5 space-y-0.5 border-l pl-2 border-sidebar-border">
                        {item.children!.map((child) => (
                          <button
                            key={child.path}
                            onClick={() => navigate(child.path)}
                            className={cn(
                              "flex items-center gap-2 w-full text-left px-2 py-1.5 rounded text-xs font-medium transition-colors",
                              isActive(child.path)
                                ? "bg-accent text-accent-foreground"
                                : "text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                            )}
                          >
                            {child.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {isAdmin && (
          <div>
            <div className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40">Admin</div>
            <button onClick={() => navigate("/admin/users")} className={cn("flex items-center gap-2 w-full text-left px-2.5 py-2 rounded-lg text-sm font-medium transition-colors text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground")}>
              <ShieldCheck className="w-4 h-4 shrink-0 opacity-70" />
              <span className="flex-1">Admin Panel</span>
            </button>
          </div>
        )}
      </nav>

      {/* Footer */}
      <div className="px-3 py-3 border-t border-sidebar-border space-y-1.5">
        <Link to="/business/billing" className="flex items-center gap-2 w-full text-left px-2.5 py-2 rounded-lg text-sm font-medium transition-colors text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground">
          <Wallet className="w-4 h-4 shrink-0 opacity-70" />
          <span>Billing & Account</span>
        </Link>
        <button
          onClick={() => navigate("/dashboard")}
          className="flex items-center gap-2 w-full text-left px-2.5 py-2 rounded-lg text-sm font-medium transition-colors text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
        >
          <ArrowLeft className="w-4 h-4 shrink-0 opacity-70" />
          <span>Exit Suite</span>
        </button>
        <div className="flex items-center justify-between px-2.5">
          <div className="flex items-center gap-1.5">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span className="text-xs text-sidebar-foreground/70">Active</span>
          </div>
          <span className="text-[10px] font-mono text-sidebar-foreground/40">v1.0.0</span>
        </div>
      </div>
    </aside>
  );
}
