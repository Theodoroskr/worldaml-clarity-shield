import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { hasProvenEmail, safeOrigin } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const errorResponse = (message: string, status = 400) =>
  new Response(JSON.stringify({ error: message }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) {
      console.error("[customer-portal] Missing STRIPE_SECRET_KEY");
      return errorResponse("Service unavailable. Please try again later.", 500);
    }

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } }
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return errorResponse("Authentication required", 401);
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseClient.auth.getUser(token);
    if (userError || !userData.user?.email) {
      console.error("[customer-portal] Auth error:", userError?.message);
      return errorResponse("Authentication required", 401);
    }

    const user = userData.user;

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
    // Resolve the billing customer from ids recorded for this account when a
    // payment was activated. The account email alone is not proof of ownership
    // of a billing record, so it is only used once the mailbox is proven.
    const candidates: string[] = [];
    const [{ data: account }, { data: screeningSubs }] = await Promise.all([
      supabaseClient.from("business_accounts").select("id, stripe_customer_id").eq("user_id", user.id).maybeSingle(),
      supabaseClient.from("screening_subscriptions").select("stripe_customer_id")
        .eq("user_id", user.id).not("stripe_customer_id", "is", null).order("updated_at", { ascending: false }).limit(5),
    ]);
    if (account?.stripe_customer_id) candidates.push(account.stripe_customer_id as string);
    for (const row of screeningSubs ?? []) {
      if (row.stripe_customer_id) candidates.push(row.stripe_customer_id as string);
    }
    if (account?.id) {
      const { data: bizSubs } = await supabaseClient.from("business_subscriptions").select("stripe_customer_id")
        .eq("business_account_id", account.id).not("stripe_customer_id", "is", null).limit(5);
      for (const row of bizSubs ?? []) {
        if (row.stripe_customer_id) candidates.push(row.stripe_customer_id as string);
      }
    }

    let customerId: string | null = null;
    for (const id of [...new Set(candidates)]) {
      const c = await stripe.customers.retrieve(id).catch(() => null);
      if (c && !(c as { deleted?: boolean }).deleted) { customerId = id; break; }
    }
    if (!customerId && hasProvenEmail(user)) {
      const customers = await stripe.customers.list({ email: user.email, limit: 1 });
      customerId = customers.data[0]?.id ?? null;
    }
    if (!customerId) {
      return errorResponse("No active subscription found for this account.", 404);
    }
    const origin = safeOrigin(req);

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/dashboard`,
    });

    return new Response(JSON.stringify({ url: portalSession.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    console.error("[customer-portal] Unhandled error:", error);
    return errorResponse("Service unavailable. Please try again later.", 500);
  }
});
