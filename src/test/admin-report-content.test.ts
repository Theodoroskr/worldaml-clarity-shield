import { describe, expect, it } from "vitest";
import { buildSections, renderHtml } from "../../supabase/functions/send-admin-report/reportContent";

const analytics: any = {
  current: {
    new_users: 100,
    active_users: 80,
    new_leads: 4,
    paid_orders: 99,
    revenue_cents: 9900,
    new_business_accounts: 3,
    new_partners: 2,
    new_deals: 5,
    sanctions_searches: 7,
    suite_screenings: 8,
    certificates: 50,
    courses_started: 40,
  },
  previous: {
    new_leads: 2,
    new_business_accounts: 1,
    new_partners: 1,
    new_deals: 2,
    sanctions_searches: 5,
    suite_screenings: 6,
  },
  lifetime: {
    total_users: 1000,
    business_accounts: 20,
    active_partners: 4,
    active_orgs: 6,
    suite_users: 10,
    revenue_cents: 99900,
    certificates: 50,
  },
  business: {
    total: 20,
    entitlements: 8,
    active_entitlements: 5,
    funnel: { checkout_started: 10, purchased: 4 },
  },
  partners: {
    active: 4,
    commission_earned_cents: 1234,
    commission_paid_cents: 500,
    pipeline_eur: 2000,
    won_eur: 3000,
    top_partners: [],
  },
  marketing: { by_form_type: [], by_referrer: [] },
  academy: { completion_rate: 50, paying_users: 99, top_courses: [] },
  actions: {
    pending_partner_apps: 2,
    deals_pending_review: 1,
    unreconciled_purchases: 9,
    courses_missing_price: 4,
    open_alerts: 3,
    new_leads_untouched: 2,
    pending_business_accounts: 1,
    pending_cobrand_requests: 0,
  },
};

function content(reportType: string) {
  return buildSections(analytics, reportType)
    .map((section) => `${section.title} ${section.rows.map((row) => `${row.label} ${row.value}`).join(" ")}`)
    .join("\n");
}

describe("Business scheduled report content", () => {
  it.each(["executive", "finance", "full"])("%s excludes Academy figures and Academy-only actions", (reportType) => {
    const text = content(reportType);
    expect(text).not.toMatch(/academy|course|certificate|paid orders|revenue|unreconciled/i);
    expect(text).not.toContain("Total users");
    expect(text).toContain("Business");
  });

  it("uses Business Admin figures throughout the Full summary", () => {
    const text = content("full");
    expect(text).toContain("Business accounts (lifetime) 20");
    expect(text).toContain("Partner commission earned");
    expect(text).toContain("Checkout → purchase conversion 40.0%");
    expect(text).not.toContain("Lead → order conversion");
    expect(text).not.toContain("Courses started");
  });

  it("keeps the Academy report available for Academy Admin", () => {
    expect(content("academy")).toContain("Academy");
    expect(content("academy")).toContain("Courses started 40");
  });

  it("renders the Full summary without Academy markup", () => {
    const html = renderHtml("Full summary", "1 Jan 2027 → 31 Jan 2027", buildSections(analytics, "full"));
    expect(html).not.toMatch(/Academy|Courses started|Certificates issued|Lifetime revenue/);
    expect(html).toContain("Business finance");
  });
});
