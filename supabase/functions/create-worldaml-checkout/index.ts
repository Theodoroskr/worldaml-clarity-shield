import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { ORG_ADMIN_REQUIRED, resolveBuyerOrg } from "../_shared/buyerOrg.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { hasProvenEmail, safeOrigin } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Legacy prices preserved for existing customers — never reused for new pricing.
const LEGACY_PRICES: Record<string, string> = {
  essentials_legacy: "price_1U9NUCLz1lUQpGdDcU0HY0k2",
  starter_legacy_annual: "price_1U9NUDLz1lUQpGdDw8qxmjng",
  professional_legacy: "price_1U9NUELz1lUQpGdDKpRJEy9I",
  compliance_legacy_annual: "price_1U9NUELz1lUQpGdD44gsuBzO",
  starter_legacy: "price_1SzfOKLz1lUQpGdDOeGRsgdn",
  compliance_legacy: "price_1SzfPqLz1lUQpGdDDtgsGVbp",
};

// New annual pricing. Each plan resolves to a Stripe price configured as a secret.
// Checkout stays disabled until the correct annual price is explicitly mapped.
const PRICE_ENV_BY_PLAN: Record<string, string> = {
  essentials: "STRIPE_PRICE_SCREENING_ESSENTIALS",
  starter: "STRIPE_PRICE_SCREENING_STARTER",
  professional: "STRIPE_PRICE_SCREENING_PROFESSIONAL",
  compliance: "STRIPE_PRICE_SCREENING_COMPLIANCE",
  api_starter: "STRIPE_PRICE_SCREENING_API_STARTER",
  api_professional: "STRIPE_PRICE_SCREENING_API_PROFESSIONAL",
  api_compliance: "STRIPE_PRICE_SCREENING_API_COMPLIANCE",
};

// Server-side annual catalogue (EUR cents). Used to build an inline annual
// price when no Stripe price ID is mapped yet, so card checkout always works.
const PLAN_CATALOGUE: Record<string, { name: string; amount: number }> = {
  essentials: { name: "WorldAML Screening — Essentials (annual)", amount: 59000 },
  starter: { name: "WorldAML Screening — Starter (annual)", amount: 119000 },
  professional: { name: "WorldAML Screening — Professional (annual)", amount: 249000 },
  compliance: { name: "WorldAML Screening — Compliance (annual)", amount: 595000 },
  api_starter: { name: "WorldAML Screening API — Starter (annual)", amount: 195000 },
  api_professional: { name: "WorldAML Screening API — Professional (annual)", amount: 395000 },
  api_compliance: { name: "WorldAML Screening API — Compliance (annual)", amount: 795000 },
};

const resolvePrice = (plan: string): string | undefined => {
  const envKey = PRICE_ENV_BY_PLAN[plan];
  if (envKey) {
    const value = Deno.env.get(envKey);
    return value && value.startsWith("price_") ? value : undefined;
  }
  return LEGACY_PRICES[plan];
};

const VALID_PLANS = [...Object.keys(PRICE_ENV_BY_PLAN), ...Object.keys(LEGACY_PRICES)];


const errorResponse = (message: string, status = 400) =>
  new Response(JSON.stringify({ error: message }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? ""
  );

  try {
    // Guest checkout: auth optional. Stripe collects email when no session.
    let userEmail: string | undefined;
    let userId: string | undefined;
    let emailProven = false;
    const authHeader = req.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.replace("Bearer ", "");
      const { data } = await supabaseClient.auth.getUser(token);
      if (data.user?.email) userEmail = data.user.email;
      if (data.user?.id) userId = data.user.id;
      emailProven = hasProvenEmail(data.user);
    }

    // A team member who does not administer their company cannot buy its plan.
    if (userId) {
      const admin = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
        { auth: { persistSession: false, autoRefreshToken: false } },
      );
      const { data: memberships } = await admin
        .from("suite_org_members").select("organization_id, role").eq("user_id", userId);
      if (resolveBuyerOrg(memberships as any).refused) return errorResponse(ORG_ADMIN_REQUIRED);
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("Invalid request body");
    }

    const { plan } = body as Record<string, unknown>;

    // Strict whitelist validation
    if (typeof plan !== "string" || !VALID_PLANS.includes(plan.toLowerCase())) {
      return errorResponse("Invalid request");
    }

    const normalizedPlan = plan.toLowerCase();
    const priceId = resolvePrice(normalizedPlan);
    const catalogue = PLAN_CATALOGUE[normalizedPlan];
    if (!priceId && !catalogue) {
      console.error("[create-worldaml-checkout] No Stripe price mapped for plan", normalizedPlan);
      return errorResponse(
        "Online checkout for this plan is not available yet. Please contact sales.",
        409
      );
    }
    const lineItem = priceId
      ? { price: priceId, quantity: 1 }
      : {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: catalogue.amount,
            recurring: { interval: "year" as const },
            product_data: { name: catalogue.name },
          },
        };


    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
      apiVersion: "2025-08-27.basil",
    });

    let customerId: string | undefined;
    // Reuse an existing Stripe customer only when the buyer has proven they
    // own the mailbox; otherwise Stripe creates a new customer at checkout.
    if (userEmail && emailProven) {
      const customers = await stripe.customers.list({ email: userEmail, limit: 1 });
      if (customers.data.length > 0) customerId = customers.data[0].id;
    }

    const origin = safeOrigin(req, "https://www.worldaml.com");
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      customer_email: !customerId && userEmail ? userEmail : undefined,
      // NOTE: `customer_creation` is only valid in `payment` mode. In subscription
      // mode Stripe always creates/attaches a Customer automatically.
      line_items: [lineItem],
      mode: "subscription",
      allow_promotion_codes: true,
      billing_address_collection: "auto",
      success_url: `${origin}/screening/activate?session_id={CHECKOUT_SESSION_ID}`,
      // Direct deep link: /platform/aml-screening redirects via client-side <Navigate>
      // which would drop the query string and hash.
      cancel_url: `${origin}/screening-monitoring?canceled=true#packages`,
      metadata: { plan: normalizedPlan, product: "worldaml", guest: userEmail ? "0" : "1", ...(userId ? { user_id: userId } : {}) },
    });

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    console.error("[create-worldaml-checkout] Error:", error);
    return errorResponse("Service unavailable. Please try again later.", 500);
  }
});
