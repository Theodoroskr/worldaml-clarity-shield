import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { Resend } from "npm:resend";
import { provisionEntitlement } from "../_shared/business/provision.ts";
import { enterpriseOrgNameFor } from "../_shared/orgCreationPolicy.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });

// Demo allowance: 5 annual searches, no monitoring, single seat.
function escapeHtml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const DEMO_QUOTA = { search: 5, monitor: 0, seats: 1 };

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } },
  );

  try {
    // Ownership always derives from the bearer token, never from the body.
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Authentication required" }, 401);
    const { data: userData } = await admin.auth.getUser(authHeader.replace("Bearer ", ""));
    const user = userData?.user;
    if (!user) return json({ error: "Authentication required" }, 401);

    // 1. Resolve (or create) the caller's organisation.
    const { data: membership } = await admin
      .from("suite_org_members")
      .select("organization_id, role")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    let orgId = membership?.organization_id as string | undefined;

    // Inside an existing company, only its administrator can claim the demo
    // (the claim makes the caller the Screening product admin).
    if (orgId && membership?.role !== "admin") {
      return json({ error: "admin_required", message: "Ask your workspace administrator to activate the Screening demo.", granted: false }, 403);
    }

    if (!orgId) {
      // Only a deliberate enterprise demo request may create a company:
      // explicit intent + company email + a real company name.
      // Academy learners, personal emails and public signups never do.
      let body: { confirm?: boolean } = {};
      try { body = await req.json(); } catch { /* empty body */ }
      const intended = user.user_metadata?.demo_intent === "screening" || body?.confirm === true;
      if (!intended) {
        return json({ error: "access_required", granted: false }, 403);
      }
      const orgName = enterpriseOrgNameFor(user.email, user.user_metadata?.company_name);
      if (!orgName) {
        return json({
          error: "enterprise_demo_required",
          message: "Demo workspaces are set up for companies. Request a demo with your company email at worldaml.com/contact-sales.",
          granted: false,
        }, 403);
      }
      const { data: org, error: orgErr } = await admin
        .from("suite_organizations")
        .insert({ name: orgName, status: "active", subscription_tier: "screening", created_by: user.id })
        .select("id")
        .single();
      if (orgErr || !org) throw orgErr ?? new Error("Could not create organisation");
      orgId = org.id as string;
      await admin
        .from("suite_org_members")
        .insert({ organization_id: orgId, user_id: user.id, role: "admin" });
    }

    // Keep the business portal pointed at the organisation that owns the products.
    await admin
      .from("business_accounts")
      .update({ organisation_id: orgId, updated_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .is("organisation_id", null);

    // 2. Never downgrade or duplicate an existing subscription.

    const { data: existingSub } = await admin
      .from("screening_subscriptions")
      .select("id, plan, status")
      .eq("organisation_id", orgId)
      .limit(1)
      .maybeSingle();

    if (existingSub) {
      return json({ plan: existingSub.plan ?? null, granted: false });
    }

    const periodStart = new Date();
    const periodEnd = new Date(periodStart);
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);

    // 3. Grant the demo through the shared provisioning path so every
    // access table (business_subscriptions, product_access,
    // product_members, screening_subscriptions) stays in sync.
    await provisionEntitlement(admin, {
      userId: user.id,
      organisationId: orgId,
      product: "screening",
      planCode: "demo",
      seats: DEMO_QUOTA.seats,
      source: "self_serve",
      interval: "year",
      currentPeriodStart: periodStart.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      metadata: { source: "hero_demo_signup" },
      screeningQuotas: { searchQuotaAnnual: DEMO_QUOTA.search, monitorQuota: DEMO_QUOTA.monitor },
    });





    try {
      await admin.rpc("ensure_default_screening_policy", { _org: orgId });
    } catch (_) { /* non-fatal */ }

    // Welcome / confirmation email — non-fatal if it fails.
    try {
      const apiKey = Deno.env.get("RESEND_API_KEY");
      if (apiKey && user.email) {
        const name = escapeHtml(
          ((user.user_metadata?.full_name as string | undefined) ?? "").split(" ")[0] || "there",
        );
        const resend = new Resend(apiKey);
        await resend.emails.send({
          from: "WorldAML Screening <info@worldaml.com>",
          to: [user.email],
          subject: "Your 5 free WorldAML screenings are active",
          html: `
  <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#fff;">
    <div style="background:#1e3a5f;padding:28px 32px;">
      <h1 style="color:#fff;margin:0;font-size:22px;font-weight:700;">Your demo is active</h1>
    </div>
    <div style="padding:28px 32px;">
      <p style="color:#374151;font-size:15px;margin:0 0 16px;">Hi ${name},</p>
      <p style="color:#374151;font-size:15px;margin:0 0 20px;line-height:1.6;">
        Your WorldAML account is confirmed and <strong>5 free screening searches</strong> have been added to your
        workspace. Screen any person or company against 1,900+ global sanctions, PEP and watchlist sources.
      </p>
      <div style="text-align:center;margin:28px 0 12px;">
        <a href="https://worldaml.com/screening" style="display:inline-block;background:#0d9488;color:#fff;text-decoration:none;padding:14px 32px;border-radius:6px;font-weight:700;font-size:15px;">
          Open your workspace &rarr;
        </a>
      </div>
      <p style="color:#6b7280;font-size:13px;margin:24px 0 0;line-height:1.5;">
        Need ongoing monitoring, adverse media or more seats? See the
        <a href="https://worldaml.com/screening-monitoring/pricing" style="color:#0d9488;">annual packages</a>,
        or reply to this email and our team will help.
      </p>
    </div>
  </div>`,
          text: `Hi ${name},\n\nYour WorldAML account is confirmed and 5 free screening searches have been added to your workspace.\n\nOpen your workspace: https://worldaml.com/screening\nPackages: https://worldaml.com/screening-monitoring/pricing\n`,
        });
      }
    } catch (mailErr) {
      console.error("demo welcome email failed", mailErr);
    }

    return json({ plan: "demo", granted: true });
  } catch (error) {
    console.error("claim-screening-demo error", error);
    return json({ error: "Could not activate the demo" }, 500);
  }
});
