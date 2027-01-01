/** Pure report-content builders. Business summaries must never include Academy metrics. */

const ADMIN_URL = "https://worldaml.com/admin/dashboard";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const eur = (c: number) => `€${Math.round((Number(c) || 0) / 100).toLocaleString()}`;
const num = (v: unknown) => Number(v ?? 0).toLocaleString();

export interface ReportRow { label: string; value: string; delta?: string; up?: boolean }
export interface ReportSection { title: string; note?: string; rows: ReportRow[] }

const r = (label: string, value: string, delta?: string, up?: boolean): ReportRow => ({ label, value, delta, up });

function pctDelta(current: unknown, previous: unknown): { delta?: string; up?: boolean } {
  const c = Number(current ?? 0);
  const p = Number(previous ?? NaN);
  if (!Number.isFinite(p)) return {};
  if (p === 0) return c > 0 ? { delta: "new", up: true } : {};
  const change = ((c - p) / Math.abs(p)) * 100;
  if (!Number.isFinite(change)) return {};
  return { delta: `${change >= 0 ? "+" : ""}${change.toFixed(0)}%`, up: change >= 0 };
}

const BUSINESS_ACTION_KEYS = [
  "pending_partner_apps",
  "deals_pending_review",
  "open_alerts",
  "new_leads_untouched",
  "pending_business_accounts",
  "pending_cobrand_requests",
];

export function buildSections(a: any, reportType: string): ReportSection[] {
  const prev = a.previous ?? null;
  const cmp = (key: string) => (prev ? pctDelta(a.current?.[key], prev?.[key]) : {});

  const mk = (label: string, key: string, fmt: (v: unknown) => string = num): ReportRow => {
    const d = cmp(key);
    return r(label, fmt(a.current?.[key]), d.delta, d.up);
  };

  // These are deliberately Business Admin figures. In particular, the shared
  // analytics feed's paid_orders/revenue_cents fields are Academy purchases.
  const executive: ReportSection = {
    title: "Headline",
    note: prev ? "Change shown against the previous equivalent period." : undefined,
    rows: [
      mk("New leads", "new_leads"),
      mk("New business accounts", "new_business_accounts"),
      mk("New partners", "new_partners"),
      mk("New deals registered", "new_deals"),
      mk("Sanctions searches", "sanctions_searches"),
      mk("Suite screenings", "suite_screenings"),
      r("Business accounts (lifetime)", num(a.lifetime?.business_accounts)),
      r("Active organisations", num(a.lifetime?.active_orgs)),
      r("Active partners", num(a.lifetime?.active_partners)),
      r("Suite users (lifetime)", num(a.lifetime?.suite_users)),
    ],
  };

  const finance: ReportSection = {
    title: "Business finance",
    rows: [
      r("Business subscriptions", num(a.business?.entitlements)),
      r("Active product entitlements", num(a.business?.active_entitlements)),
      r("Partner commission earned", eur(a.partners?.commission_earned_cents)),
      r("Partner commission paid", eur(a.partners?.commission_paid_cents)),
      r("Partner pipeline", `€${num(a.partners?.pipeline_eur)}`),
      r("Partner won", `€${num(a.partners?.won_eur)}`),
    ],
  };

  const sales: ReportSection = {
    title: "Sales pipeline",
    rows: [
      mk("New leads", "new_leads"),
      mk("New business accounts", "new_business_accounts"),
      mk("New deals registered", "new_deals"),
      r("Checkouts started", num(a.business?.funnel?.checkout_started)),
      r("Purchases", num(a.business?.funnel?.purchased)),
      r("Checkout → purchase conversion", (() => {
        const started = Number(a.business?.funnel?.checkout_started ?? 0);
        const purchased = Number(a.business?.funnel?.purchased ?? 0);
        return started ? `${((purchased / started) * 100).toFixed(1)}%` : "—";
      })()),
      ...(a.marketing?.by_form_type ?? []).slice(0, 5).map((x: any) => r(`Enquiries · ${x.label}`, num(x.n))),
    ],
  };

  const academy: ReportSection = {
    title: "Academy",
    rows: [
      mk("Courses started", "courses_started"),
      mk("Courses completed", "courses_completed"),
      mk("Certificates issued", "certificates"),
      r("Completion rate", `${a.academy?.completion_rate ?? 0}%`),
      r("Paying learners", num(a.academy?.paying_users)),
      ...(a.academy?.top_courses ?? []).slice(0, 5).map((c: any) => r(`Top course · ${c.title}`, `${c.enrolments} enrolments`)),
    ],
  };

  const business: ReportSection = {
    title: "Business",
    rows: [
      mk("New business accounts", "new_business_accounts"),
      r("Total accounts", num(a.business?.total)),
      r("Active product entitlements", num(a.business?.active_entitlements)),
      r("Checkouts started", num(a.business?.funnel?.checkout_started)),
      r("Purchases", num(a.business?.funnel?.purchased)),
    ],
  };

  const partners: ReportSection = {
    title: "Partners",
    rows: [
      r("Active partners", num(a.partners?.active)),
      mk("New deals registered", "new_deals"),
      r("Pipeline", `€${num(a.partners?.pipeline_eur)}`),
      r("Won", `€${num(a.partners?.won_eur)}`),
      r("Commission earned", eur(a.partners?.commission_earned_cents)),
      ...(a.partners?.top_partners ?? []).slice(0, 5).map((p: any) => r(`Top partner · ${p.name}`, `${p.deals} deals`)),
    ],
  };

  const marketing: ReportSection = {
    title: "Marketing",
    rows: [
      mk("New leads", "new_leads"),
      ...(a.marketing?.by_form_type ?? []).slice(0, 6).map((x: any) => r(`Form · ${x.label}`, num(x.n))),
      ...(a.marketing?.by_referrer ?? []).slice(0, 5).map((x: any) => r(`Source · ${x.label}`, num(x.n))),
    ],
  };

  const actions: ReportSection = {
    title: "Requires attention",
    note: "Items waiting on the team.",
    rows: Object.entries(a.actions ?? {})
      .filter(([, v]) => Number(v) > 0)
      .map(([k, v]) => r(k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), num(v))),
  };

  const businessActions: ReportSection = {
    title: "Requires attention",
    note: "Business Admin items waiting on the team.",
    rows: Object.entries(a.actions ?? {})
      .filter(([k, v]) => BUSINESS_ACTION_KEYS.includes(k) && Number(v) > 0)
      .map(([k, v]) => r(k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), num(v))),
  };

  switch (reportType) {
    case "academy": return [academy, actions];
    case "business": return [business, actions];
    case "partners": return [partners, actions];
    case "marketing": return [marketing, actions];
    case "finance": return [finance, businessActions];
    case "sales": return [sales, actions];
    case "full": return [executive, finance, sales, business, partners, marketing, businessActions];
    case "executive":
    default: return [executive, businessActions];
  }
}

export function renderHtml(name: string, periodLabel: string, sections: ReportSection[], opts: { isTest?: boolean; description?: string } = {}): string {
  const body = sections
    .filter((s) => s.rows.length)
    .map(
      (s) => `
      <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#64748b;margin:26px 0 4px;">${esc(s.title)}</h2>
      ${s.note ? `<p style="margin:0 0 8px;font-size:12px;color:#94a3b8;">${esc(s.note)}</p>` : ""}
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;">
        ${s.rows
          .map(
            (row) => `<tr>
              <td style="padding:7px 0;border-bottom:1px solid #eef2f7;color:#334155;">${esc(row.label)}</td>
              <td align="right" style="padding:7px 0;border-bottom:1px solid #eef2f7;color:#0f172a;font-weight:600;">
                ${esc(row.value)}${row.delta ? `<span style="margin-left:8px;font-weight:600;font-size:12px;color:${row.up ? "#0d9488" : "#dc2626"};">${esc(row.delta)}</span>` : ""}
              </td>
            </tr>`,
          )
          .join("")}
      </table>`,
    )
    .join("");

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;background:#fff;">
    ${opts.isTest ? `<div style="background:#fef3c7;color:#92400e;padding:10px 32px;font-size:13px;font-weight:600;">TEST SEND — this is a preview of a scheduled WorldAML report.</div>` : ""}
    <div style="background:#1e3a5f;padding:26px 32px;">
      <h1 style="color:#fff;margin:0;font-size:19px;font-weight:700;">WorldAML — ${esc(name)}</h1>
      <p style="color:#a5b4c6;margin:6px 0 0;font-size:13px;">${esc(periodLabel)}</p>
      ${opts.description ? `<p style="color:#a5b4c6;margin:6px 0 0;font-size:12px;">${esc(opts.description)}</p>` : ""}
    </div>
    <div style="padding:8px 32px 28px;">
      ${body || `<p style="font-size:14px;color:#64748b;">No activity recorded for this period.</p>`}
      <a href="${ADMIN_URL}" style="display:inline-block;margin-top:26px;background:#0d9488;color:#fff;text-decoration:none;padding:11px 24px;border-radius:6px;font-weight:600;font-size:14px;">Open admin dashboard →</a>
    </div>
    <div style="padding:16px 32px;border-top:1px solid #e5e7eb;">
      <p style="color:#9ca3af;font-size:12px;margin:0;">
        Internal WorldAML report. Aggregated figures only — no customer personal data is included.
      </p>
    </div>
  </div>`;
}
