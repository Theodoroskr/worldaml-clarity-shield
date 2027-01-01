import { Resend } from "npm:resend";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { buildSections, renderHtml } from "./reportContent.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const FROM_EMAIL = "WorldAML <forms@worldaml.com>";

/** Mirrors src/lib/adminAnalytics.ts resolveRange (UTC-based, server side). */
function resolveRange(key: string): { from: Date; to: Date } {
  const now = new Date();
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const endOfToday = new Date(todayStart.getTime() + 86_400_000);
  const day = 86_400_000;
  switch (key) {
    case "today": return { from: todayStart, to: endOfToday };
    case "last_7_days": return { from: new Date(todayStart.getTime() - 6 * day), to: endOfToday };
    case "this_month": return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), to: endOfToday };
    case "last_month": return {
      from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
      to: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    };
    case "this_quarter": {
      const q = Math.floor(now.getUTCMonth() / 3) * 3;
      return { from: new Date(Date.UTC(now.getUTCFullYear(), q, 1)), to: endOfToday };
    }
    case "this_year": return { from: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)), to: endOfToday };
    default: return { from: new Date(todayStart.getTime() - 29 * day), to: endOfToday };
  }
}

/** Schedule check: honours frequency plus optional day-of-week / day-of-month / send hour (UTC). */
function isDue(r: any): boolean {
  const frequency = r.frequency;
  if (!frequency || frequency === "none") return false;

  const now = new Date();
  const sendHour = Number.isFinite(Number(r.send_hour_utc)) ? Number(r.send_hour_utc) : 7;
  if (now.getUTCHours() < sendHour) return false;

  if (frequency === "weekly" && r.day_of_week !== null && r.day_of_week !== undefined) {
    if (now.getUTCDay() !== Number(r.day_of_week)) return false;
  }
  if (frequency === "monthly" && r.day_of_month !== null && r.day_of_month !== undefined) {
    if (now.getUTCDate() !== Number(r.day_of_month)) return false;
  }

  if (!r.last_run_at) return true;
  const elapsed = Date.now() - new Date(r.last_run_at).getTime();
  const day = 86_400_000;
  if (frequency === "daily") return elapsed >= 0.9 * day;
  if (frequency === "weekly") return elapsed >= 6.5 * day;
  if (frequency === "monthly") return elapsed >= 27.5 * day;
  return false;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey);

    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "").trim();

    // Scheduled invocations present the shared scheduler secret; humans an admin JWT.
    const cronSecret = Deno.env.get("ADMIN_REPORT_CRON_SECRET");
    const isCron =
      (!!cronSecret && req.headers.get("x-cron-secret") === cronSecret) || (!!token && token === serviceKey);

    let actorEmail: string | null = null;
    if (!isCron) {
      if (!token) return json({ error: "Unauthorized" }, 401);
      const { data: { user }, error } = await admin.auth.getUser(token);
      if (error || !user) return json({ error: "Unauthorized" }, 401);
      const { data: role } = await admin
        .from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
      if (!role) return json({ error: "Admin access required" }, 403);
      actorEmail = user.email ?? null;
    }

    const payload = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const reportId: string | undefined = payload?.report_id;
    const mode: "send" | "preview" | "test" = payload?.mode === "preview" || payload?.mode === "test" ? payload.mode : "send";

    if ((mode === "preview" || mode === "test") && isCron) {
      return json({ error: "Preview and test sends require an admin session" }, 403);
    }

    let reports: any[] = [];
    if (reportId) {
      const { data } = await admin.from("admin_reports").select("*").eq("id", reportId).maybeSingle();
      if (!data) return json({ error: "Report not found" }, 404);
      reports = [data];
    } else {
      const { data } = await admin.from("admin_reports").select("*").eq("is_active", true).neq("frequency", "none");
      reports = (data ?? []).filter((row) => isDue(row));
    }

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const resend = resendApiKey ? new Resend(resendApiKey) : null;
    const results: { report: string; status: string; error?: string }[] = [];

    for (const rep of reports) {
      const startedAt = Date.now();
      const { from, to } = resolveRange(rep.range_key);
      let status = "sent";
      let errorMessage: string | null = null;
      let summary: unknown = null;
      const periodLabel = `${from.toISOString().slice(0, 10)} → ${new Date(to.getTime() - 1).toISOString().slice(0, 10)}`;

      try {
        const { data: analytics, error: rpcError } = await admin.rpc("admin_analytics", {
          _from: from.toISOString(),
          _to: to.toISOString(),
        });
        if (rpcError) throw new Error(rpcError.message);

        const sections = buildSections(analytics, rep.report_type);
        summary = { headline: (sections[0]?.rows ?? []).map((x) => [x.label, x.value]) };

        // Preview: return the rendered HTML without sending or logging.
        if (mode === "preview") {
          return json({
            success: true,
            preview: true,
            report: rep.name,
            period: periodLabel,
            html: renderHtml(rep.name, periodLabel, sections, { description: rep.description ?? undefined }),
          });
        }

        const recipients: string[] =
          mode === "test"
            // A test always goes to the administrator who requested it.
            ? [String(actorEmail || "")].filter((e) => /.+@.+\..+/.test(e))
            : (rep.recipients ?? []).filter((e: string) => /.+@.+\..+/.test(e));

        if (!recipients.length) {
          throw new Error(mode === "test" ? "No test recipient available" : "No valid recipients configured");
        }
        if (!resend) throw new Error("Email sending is not configured");

        const { error: sendError } = await resend.emails.send({
          from: FROM_EMAIL,
          to: recipients,
          subject: `${mode === "test" ? "[TEST] " : ""}${rep.name} — ${periodLabel}`,
          html: renderHtml(rep.name, periodLabel, sections, {
            isTest: mode === "test",
            description: rep.description ?? undefined,
          }),
        });
        if (sendError) throw new Error((sendError as any)?.message ?? "Email delivery failed");

        if (mode === "send") {
          await admin.from("admin_reports").update({ last_run_at: new Date().toISOString() }).eq("id", rep.id);
        } else {
          await admin.from("admin_reports").update({ last_test_at: new Date().toISOString() }).eq("id", rep.id);
        }
      } catch (err) {
        status = "failed";
        errorMessage = err instanceof Error ? err.message : String(err);
      }

      await admin.from("admin_report_runs").insert({
        report_id: rep.id,
        report_name: rep.name,
        report_type: rep.report_type,
        period_start: from.toISOString(),
        period_end: to.toISOString(),
        recipients: mode === "test" ? [actorEmail].filter(Boolean) : (rep.recipients ?? []),
        status,
        error_message: errorMessage,
        summary,
        trigger_type: mode === "test" ? "test" : isCron ? "scheduled" : "manual",
        duration_ms: Date.now() - startedAt,
      });

      results.push({ report: rep.name, status, error: errorMessage ?? undefined });
    }

    return json({ success: true, processed: results.length, results });
  } catch (err) {
    console.error("send-admin-report error:", err);
    return json({ error: "Internal server error" }, 500);
  }
});
