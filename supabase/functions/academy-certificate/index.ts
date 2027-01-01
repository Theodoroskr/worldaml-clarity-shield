import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.110.2";
import { corsHeaders } from "npm:@supabase/supabase-js@2.110.2/cors";
import Stripe from "https://esm.sh/stripe@18.5.0?target=deno";
import { z } from "npm:zod@3.25.76";
import { safeOrigin } from "../_shared/security.ts";
import { CERTIFICATE_TOKEN_PATTERN, CERTIFICATE_PRICES, certificatePdfAllowed, certificateSessionPaid } from "../_shared/certificatePricing.ts";
import { certificatePdf } from "./pdf.ts";
const schema = z.object({
  action: z.enum(["status", "checkout", "verify", "download"]),
  token: z.string().regex(CERTIFICATE_TOKEN_PATTERN),
  currency: z.enum(["eur", "usd", "gbp", "inr"]).default("eur"),
  sessionId: z.string().regex(/^cs_[A-Za-z0-9_]{10,200}$/).optional(),
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const input = schema.safeParse(await req.json().catch(() => null));
    if (!input.success) return json({ error: "Invalid certificate request" }, 400);
    const { action, token, currency, sessionId } = input.data;
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const auth = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
    const bearer = req.headers.get("Authorization")?.replace(/^Bearer /, "");
    const user = bearer ? (await auth.auth.getUser(bearer)).data.user : null;
    const { data: cert, error: certError } = await admin.from("academy_certificates").select("*").eq("share_token", token).maybeSingle();
    if (certError) throw certError;
    if (!cert) return json({ error: "Certificate not found" }, 404);
    const owner = !!user && cert.user_id === user.id;
    if ((action === "checkout" || action === "verify") && !user) return json({ error: "Sign in to purchase your PDF certificate" }, 401);
    if ((action === "checkout" || action === "verify") && !owner) return json({ error: "Certificate not found" }, 404);
    const { data: payment, error: paymentError } = await admin.from("academy_certificate_payments").select("*").eq("certificate_id", cert.id).maybeSingle();
    if (paymentError) throw paymentError;
    const allowed = certificatePdfAllowed(cert.pdf_included, owner, payment?.status);
    if (action === "status") return json({ pdfAvailable: allowed, included: cert.pdf_included, owner });
    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2025-08-27.basil" });
    const reconcile = async (id: string) => {
      const session = await stripe.checkout.sessions.retrieve(id);
      if (!certificateSessionPaid(session, user!.id, cert.id)) return false;
      const items = await stripe.checkout.sessions.listLineItems(id, { limit: 2 });
      if (items.data.length !== 1 || items.data[0].price?.id !== CERTIFICATE_PRICES[session.currency as keyof typeof CERTIFICATE_PRICES].price || items.data[0].quantity !== 1) return false;
      // A session is tied to this award and signed-in buyer, never just their email.
      const { error } = await admin.from("academy_certificate_payments").upsert({ certificate_id: cert.id, user_id: user!.id, stripe_session_id: id, status: "paid", currency: session.currency, amount_cents: session.amount_total, paid_at: new Date().toISOString() });
      if (error) throw error;
      return true;
    };
    if (action === "verify") {
      if (!sessionId) return json({ error: "Missing checkout session" }, 400);
      if (!await reconcile(sessionId)) return json({ error: "Payment is not completed. No PDF has been unlocked." }, 409);
      return json({ pdfAvailable: true });
    }
    if (action === "checkout") {
      if (allowed) return json({ pdfAvailable: true });
      if (payment) {
        const previous = await stripe.checkout.sessions.retrieve(payment.stripe_session_id);
        if (await reconcile(previous.id)) return json({ pdfAvailable: true });
        if (previous.status === "open" && previous.url) return json({ url: previous.url });
      }
      const origin = safeOrigin(req);
      const path = `${origin}/academy/certificate/${token}`;
      const session = await stripe.checkout.sessions.create({ mode: "payment", client_reference_id: user!.id,
        customer_email: user!.email, line_items: [{ price: CERTIFICATE_PRICES[currency].price, quantity: 1 }],
        success_url: `${path}?certificate_purchase=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${path}?certificate_purchase=cancelled`,
        metadata: { kind: "certificate_pdf", user_id: user!.id, certificate_id: cert.id },
      }, { idempotencyKey: `certificate:${cert.id}:${payment?.stripe_session_id ?? "first"}` });
      const row = { certificate_id: cert.id, user_id: user!.id, stripe_session_id: session.id, status: "pending", currency, amount_cents: CERTIFICATE_PRICES[currency].amount };
      const write = payment ? await admin.from("academy_certificate_payments").update(row).eq("certificate_id", cert.id).eq("status", "pending").eq("stripe_session_id", payment.stripe_session_id) : await admin.from("academy_certificate_payments").insert(row);
      if (write.error && write.error.code !== "23505") throw write.error;
      return json({ url: session.url });
    }
    if (!allowed) return json({ error: "Purchase the PDF certificate first. Your badge remains free." }, 403);
    const { data: course, error } = await admin.from("academy_courses").select("title,slug,cpd_hours").eq("id", cert.course_id).single();
    if (error) throw error;
    const details = { title: cert.course_title_at_issue ?? course.title, slug: cert.course_slug_at_issue ?? course.slug, cpd_hours: cert.cpd_hours_at_issue ?? course.cpd_hours };
    return json({ pdf: await certificatePdf(cert, details), filename: `WorldAML-Certificate-${details.slug}.pdf` });
  } catch (error) {
    console.error("academy-certificate request failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "Could not complete your certificate request. Please try again." }, 500);
  }
});
