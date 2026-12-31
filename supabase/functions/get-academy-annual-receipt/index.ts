// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    // A receipt is only ever shown to the signed-in buyer.
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userData, error: userErr } = await supabase.auth.getUser(
      authHeader.slice("Bearer ".length),
    );
    const userId = userData?.user?.id;
    if (userErr || !userId) return json({ error: "Sign in required" }, 401);

    const body = await req.json().catch(() => ({}));
    const sessionId: unknown = body?.session_id;
    if (typeof sessionId !== "string" || !/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) {
      return json({ error: "Missing or invalid session_id" }, 400);
    }

    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
      apiVersion: "2024-06-20",
    });

    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["payment_intent", "payment_intent.latest_charge", "invoice"],
    });

    // Only Academy annual-pass sessions are served here, and only once paid.
    if (session.metadata?.kind !== "annual_pass") {
      return json({ error: "Not found" }, 404);
    }
    // The checkout must have been started by this same account.
    if (!session.metadata?.user_id || session.metadata.user_id !== userId) {
      return json({ error: "Not found" }, 404);
    }
    if (session.payment_status !== "paid") {
      return json({ error: "Payment not completed" }, 404);
    }

    const pi: any = session.payment_intent;
    const charge: any = pi?.latest_charge ?? null;
    const invoice: any = session.invoice ?? null;

    return json({
      session_id: session.id,
      payment_status: session.payment_status,
      amount_total: session.amount_total,
      currency: session.currency,
      created: session.created,
      payment_intent_id: typeof pi === "string" ? pi : pi?.id ?? null,
      charge_id: charge?.id ?? null,
      receipt_url: charge?.receipt_url ?? null,
      receipt_number: charge?.receipt_number ?? null,
      invoice_id: typeof invoice === "string" ? invoice : invoice?.id ?? null,
      invoice_number: invoice?.number ?? null,
      invoice_hosted_url: invoice?.hosted_invoice_url ?? null,
      invoice_pdf: invoice?.invoice_pdf ?? null,
    });
  } catch (err: any) {
    console.error("get-academy-annual-receipt error:", err);
    return json({ error: "Could not load receipt" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
