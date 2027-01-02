// Self-service extra Screening packs: an organisation admin on a paid plan
// buys extra searches or monitored entities with a one-off card payment.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.110.2";
import { corsHeaders } from "npm:@supabase/supabase-js@2.110.2/cors";
import Stripe from "npm:stripe@18.5.0";
import { z } from "npm:zod@3.25.76";
import { safeOrigin } from "../_shared/security.ts";
import { EXTRA_SESSION_KIND, canBuyExtras, creditExtraPack, paidExtraSession } from "../_shared/screeningExtras.ts";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("checkout"), packKey: z.string().regex(/^[a-z0-9_]{3,40}$/) }),
  z.object({ action: z.literal("verify"), sessionId: z.string().regex(/^cs_[A-Za-z0-9_]{10,200}$/) }),
]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!bearer) return json({ error: "Sign in to continue" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: userData } = await admin.auth.getUser(bearer);
    const user = userData?.user;
    if (!user) return json({ error: "Sign in to continue" }, 401);

    const input = schema.safeParse(await req.json().catch(() => null));
    if (!input.success) return json({ error: "Invalid request" }, 400);

    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2025-08-27.basil" });

    if (input.data.action === "verify") {
      const session = await stripe.checkout.sessions.retrieve(input.data.sessionId).catch(() => null);
      const paid = paidExtraSession(session);
      if (!paid) return json({ error: "Payment is not completed. No extra allowance was added." }, 409);
      // Only the person who started this checkout can confirm it.
      if (paid.userId !== user.id) return json({ error: "This payment belongs to a different account." }, 403);
      await creditExtraPack(admin, session);
      return json({ credited: true, kind: paid.kind, quantity: paid.quantity });
    }

    // Everything below acts as the signed-in user, so the database decides
    // which organisation they belong to and whether they administer it.
    const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    const { data: orgId } = await asUser.rpc("current_user_screening_org");
    if (!orgId) return json({ error: "No Screening workspace found for your account." }, 403);
    const { data: isOrgAdmin } = await asUser.rpc("screening_is_org_admin", { _org: orgId });
    if (isOrgAdmin !== true) {
      return json({ error: "Only your organisation's administrator can buy extra packs." }, 403);
    }

    const { data: access } = await admin
      .from("product_access")
      .select("status, plan, current_period_end")
      .eq("organisation_id", orgId)
      .eq("product", "screening")
      .maybeSingle();
    if (!canBuyExtras(access)) {
      return json({ error: "Extra packs are available on active paid plans. Choose a plan first.", code: "plan_required" }, 403);
    }

    const { data: pack } = await admin
      .from("screening_extra_packs")
      .select("key, kind, quantity, price_cents, currency, label")
      .eq("key", input.data.packKey)
      .eq("active", true)
      .maybeSingle();
    if (!pack) return json({ error: "This pack is no longer available." }, 404);

    // Reuse the Stripe customer already stored for this organisation's plan.
    const { data: sub } = await admin
      .from("screening_subscriptions")
      .select("stripe_customer_id")
      .eq("organisation_id", orgId)
      .not("stripe_customer_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const customerId = (sub?.stripe_customer_id as string | null) ?? undefined;

    const back = `${safeOrigin(req, "https://www.worldaml.com")}/suite/settings?tab=modules`;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      customer_email: !customerId && user.email ? user.email : undefined,
      client_reference_id: user.id,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: pack.currency,
          unit_amount: pack.price_cents,
          product_data: { name: `WorldAML Screening — ${pack.label}` },
        },
      }],
      invoice_creation: { enabled: true },
      success_url: `${back}&extras=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${back}&extras=cancelled`,
      metadata: {
        kind: EXTRA_SESSION_KIND,
        user_id: user.id,
        organisation_id: String(orgId),
        pack_key: pack.key,
        pack_kind: pack.kind,
        quantity: String(pack.quantity),
        price_cents: String(pack.price_cents),
      },
    });
    return json({ url: session.url });
  } catch (error) {
    console.error("screening-extras request failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "Could not complete your request. Please try again." }, 500);
  }
});
