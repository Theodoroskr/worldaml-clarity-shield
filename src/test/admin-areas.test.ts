import { describe, expect, it } from "vitest";
import {
  ACADEMY_NAV, ADMIN_AREAS, BUSINESS_NAV, LEGACY_ACADEMY_ADMIN_PATHS,
  notificationArea, resolveAdminPath, withoutAcademyMetrics,
} from "@/lib/adminAreas";
import { EVENT_TYPES, eventTypesForArea, notificationActionUrl } from "@/lib/adminNotifications";
import { summaryRows } from "@/lib/adminReportExport";

describe("Business Admin and Academy Admin are separate", () => {
  it("share no menu item", () => {
    const business = new Set(BUSINESS_NAV.map((n) => n.path));
    expect(ACADEMY_NAV.filter((n) => business.has(n.path))).toEqual([]);
    expect(BUSINESS_NAV.every((n) => n.path.startsWith("/admin/"))).toBe(true);
    expect(ACADEMY_NAV.every((n) => n.path.startsWith("/academy-admin/"))).toBe(true);
    const labels = (nav: typeof BUSINESS_NAV) => nav.map((n) => n.label.toLowerCase());
    expect(labels(BUSINESS_NAV).filter((l) => /academy|course|learner|certificate|purchase/.test(l))).toEqual([]);
  });

  it("give each area its own home and alerts page", () => {
    expect(ADMIN_AREAS.business.home).toBe("/admin/dashboard");
    expect(ADMIN_AREAS.academy.home).toBe("/academy-admin/dashboard");
    expect(ADMIN_AREAS.academy.notifications).not.toBe(ADMIN_AREAS.business.notifications);
  });

  it("put every alert type in exactly one area", () => {
    const academy = eventTypesForArea("academy").map((e) => e.eventType);
    const business = eventTypesForArea("business").map((e) => e.eventType);
    expect(academy.sort()).toEqual(["purchase_failed", "purchase_reconciliation", "purchase_stale_pending", "purchase_success"]);
    expect(business.filter((e) => academy.includes(e))).toEqual([]);
    expect(academy.length + business.length).toBe(EVENT_TYPES.length);
  });

  it("send saved Academy payment alerts to Academy Admin and leads to Business Admin", () => {
    const saved = { event_type: "purchase_failed", category: "finance", nav_path: "/admin/purchase-status" };
    expect(notificationArea(saved)).toBe("academy");
    expect(notificationArea({ event_type: "new_lead", category: "marketing", nav_path: "/admin/dashboard" })).toBe("business");
    expect(notificationArea({ event_type: "security_issue", category: "Security", nav_path: "/admin/security" })).toBe("business");
    expect(notificationArea({ event_type: "future_course_alert", category: "academy", nav_path: null })).toBe("academy");
  });

  it("keep old Academy admin links working", () => {
    expect(LEGACY_ACADEMY_ADMIN_PATHS).toEqual({
      "/admin/academy-users": "/academy-admin/signups",
      "/admin/academy-funnel": "/academy-admin/funnel",
      "/admin/purchase-status": "/academy-admin/purchase-status",
      "/admin/reconcile-purchases": "/academy-admin/reconcile-purchases",
      "/admin/recognition": "/academy-admin/recognition",
    });
    expect(resolveAdminPath("/admin/purchase-status?status=failed")).toBe("/academy-admin/purchase-status?status=failed");
    expect(resolveAdminPath("/admin/partners")).toBe("/admin/partners");
    expect(resolveAdminPath(null)).toBeNull();
    const alert: any = { event_type: "purchase_failed", category: "finance", entity_type: "purchase", entity_id: "x", nav_path: "/admin/purchase-status", action_url: "/admin/purchase-status" };
    expect(notificationActionUrl(alert)).toBe("/academy-admin/purchase-status");
  });

  it("keep Academy figures out of Business Admin numbers and exports", () => {
    expect(withoutAcademyMetrics({ new_users: 5, revenue_cents: 2900, certificates: 3, new_leads: 2 })).toEqual({ new_users: 5, new_leads: 2 });
    const analytics: any = { current: {}, lifetime: {}, actions: {} };
    const business = summaryRows(analytics, "business").map((r) => r.metric);
    const academy = summaryRows(analytics, "academy").map((r) => r.metric);
    expect(business.filter((m) => academy.includes(m))).toEqual([]);
    expect(business).not.toContain("Revenue (EUR)");
    expect(academy).toEqual(expect.arrayContaining(["Revenue (EUR)", "Certificates issued", "Unreconciled purchases"]));
    expect(business.length + academy.length).toBe(summaryRows(analytics).length);
  });
});
