import { useEffect } from "react";
import { Outlet, useNavigate, useLocation, Navigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Loader2, ArrowLeft, ArrowLeftRight, Shield, GraduationCap, ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { AdminNotificationProvider, useAdminNotifications } from "@/hooks/useAdminNotifications";
import AdminNotificationBell from "@/components/admin/AdminNotificationBell";
import { ADMIN_AREAS, AdminArea } from "@/lib/adminAreas";

function AdminShell({ area }: { area: AdminArea }) {
  const config = ADMIN_AREAS[area];
  const NAV = config.nav;
  const AreaIcon = area === "academy" ? GraduationCap : Shield;
  const { user, isLoading, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const { countsByPath } = useAdminNotifications();
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isLoading && !user) navigate("/login");
    if (!isLoading && user && !isAdmin) navigate("/dashboard");
  }, [user, isLoading, isAdmin, navigate]);

  if (isLoading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  // Hard route-level block: non-admins never render any admin chrome or child route.
  if (!user) return <Navigate to="/login" replace />;
  if (!isAdmin) return <Navigate to="/dashboard" replace />;

  return (
    <div className="min-h-screen flex bg-muted/30">
      {/* Sidebar */}
      <aside className="w-56 bg-card border-r border-border flex flex-col shrink-0">
        <div className="p-4 border-b border-border flex items-center gap-2">
          <AreaIcon className="w-5 h-5 text-primary" />
          <span className="font-bold text-foreground text-sm">{config.title}</span>
        </div>
        <nav aria-label={config.title} className="flex-1 p-2 space-y-3 overflow-y-auto">
          {Array.from(new Set(NAV.map(n => n.section || "Main"))).map(section => (
            <div key={section} className="space-y-0.5">
              <button
                type="button"
                onClick={() => setClosed(c => ({ ...c, [section]: !c[section] }))}
                className="w-full flex items-center gap-1 px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 hover:text-foreground"
              >
                <ChevronRight className={cn("w-3 h-3 transition-transform", !closed[section] && "rotate-90")} />
                {section}
              </button>
              {!closed[section] && NAV.filter(n => (n.section || "Main") === section).map(n => (
                <button
                  key={n.path}
                  onClick={() => navigate(n.path)}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors",
                    location.pathname.startsWith(n.path)
                      ? "bg-primary/10 text-primary font-medium"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <n.icon className="w-4 h-4" />
                  <span className="flex-1 text-left">{n.label}</span>
                  {(countsByPath[n.path] ?? 0) > 0 && (
                    <span
                      className={cn(
                        "min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-semibold flex items-center justify-center",
                        n.critical
                          ? "bg-destructive"
                          : "bg-amber-500"
                      )}
                      title={`${countsByPath[n.path]} item${countsByPath[n.path] === 1 ? "" : "s"} need attention`}
                    >
                      {countsByPath[n.path]}
                    </span>
                  )}
                </button>
              ))}

            </div>
          ))}
        </nav>
        <div className="p-2 border-t border-border space-y-0.5">
          <button onClick={() => navigate(config.other.path)} className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
            <ArrowLeftRight className="w-3.5 h-3.5" /> {config.other.label}
          </button>
          <button onClick={() => navigate(config.exit.path)} className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" /> {config.exit.label}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-12 shrink-0 border-b border-border bg-card flex items-center justify-end gap-1 px-4">
          <AdminNotificationBell />
        </header>
        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default function AdminLayout({ area = "business" }: { area?: AdminArea }) {
  return (
    <AdminNotificationProvider area={area}>
      <AdminShell area={area} />
    </AdminNotificationProvider>
  );
}
