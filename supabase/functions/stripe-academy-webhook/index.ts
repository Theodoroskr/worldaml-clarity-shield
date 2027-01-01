// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { Resend } from "npm:resend";
import { unfinishedCheckoutOutcome } from "./checkoutOutcome.ts";

// Public webhook — no CORS needed for Stripe callbacks, but include for browser debugging
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "stripe-signature, content-type",
};

const ADMIN_ALERT_EMAIL = "theodoros@infocreditgroup.com";
const FROM_EMAIL = "WorldAML <info@worldaml.com>";

async function notifyAdminPaymentIssue(params: {
  eventType: string;
  sessionId?: string | null;
  paymentIntentId?: string | null;
  customerEmail?: string | null;
  amount?: number | null;
  currency?: string | null;
  reason?: string | null;
  courseSlug?: string | null;
}) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) {
    console.warn("RESEND_API_KEY not set — skipping admin alert");
    return;
  }
  try {
    const resend = new Resend(apiKey);
    const amountFmt =
      params.amount != null
        ? `${(params.amount / 100).toFixed(2)} ${(params.currency ?? "eur").toUpperCase()}`
        : "—";
    const rows = [
      ["Event", params.eventType],
      ["Course", params.courseSlug ?? "—"],
      ["Customer", params.customerEmail ?? "—"],
      ["Amount", amountFmt],
      ["Reason", params.reason ?? "—"],
      ["Checkout Session", params.sessionId ?? "—"],
      ["Payment Intent", params.paymentIntentId ?? "—"],
      ["Time (UTC)", new Date().toISOString()],
    ];
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;">
        <h2 style="margin:0 0 16px;color:#b91c1c;">Academy payment ${params.eventType}</h2>
        <p style="margin:0 0 16px;">A Stripe payment did not complete successfully. Details below:</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${rows
            .map(
              ([k, v]) =>
                `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;width:160px;">${k}</td><td style="padding:6px 8px;border:1px solid #e2e8f0;word-break:break-all;">${v}</td></tr>`,
            )
            .join("")}
        </table>
        <p style="margin:16px 0 0;font-size:12px;color:#64748b;">Review in Admin → Purchase Status, or in the Stripe Dashboard.</p>
      </div>`;
    await resend.emails.send({
      from: FROM_EMAIL,
      to: [ADMIN_ALERT_EMAIL],
      subject: `[WorldAML] Payment ${params.eventType}${params.customerEmail ? ` — ${params.customerEmail}` : ""}`,
      html,
    });
  } catch (err) {
    console.error("Failed to send admin alert email:", err);
  }
}

async function sendCustomerRecoveryEmail(params: {
  supabase: ReturnType<typeof createClient>;
  sessionId: string | null;
  paymentIntentId?: string | null;
  toEmail: string | null;
  courseSlug: string | null;
  amountCents: number | null;
  currency: string | null;
  failureReason: string | null;
}) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) {
    console.warn("RESEND_API_KEY not set — skipping customer recovery email");
    return;
  }
  if (!params.toEmail) {
    console.warn("No customer email available — skipping recovery email");
    return;
  }
  if (!params.sessionId && !params.paymentIntentId) {
    console.warn("No session/PI id — cannot dedupe recovery email, skipping");
    return;
  }

  // Dedupe + load course title in one go
  const query = params.sessionId
    ? params.supabase.from("academy_course_purchases").select("id,course_slug,recovery_email_sent_at").eq("stripe_session_id", params.sessionId).maybeSingle()
    : params.supabase.from("academy_course_purchases").select("id,course_slug,recovery_email_sent_at").eq("stripe_payment_intent_id", params.paymentIntentId!).maybeSingle();
  const { data: row } = await query;
  if (!row) {
    console.warn("No purchase row found for recovery email");
    return;
  }
  if (row.recovery_email_sent_at) {
    console.log("Recovery email already sent for purchase", row.id);
    return;
  }

  const slug = params.courseSlug ?? row.course_slug ?? null;

  // Fetch course title (best-effort)
  let courseTitle = slug ?? "your WorldAML Academy course";
  if (slug) {
    const { data: course } = await params.supabase
      .from("academy_courses")
      .select("title")
      .eq("slug", slug)
      .maybeSingle();
    if (course?.title) courseTitle = course.title;
  }

  // Annual pass has no per-course page — send buyers back to the Academy landing.
  const isAnnualPass = !slug || slug === "__annual_pass__";
  const retryUrl = isAnnualPass
    ? "https://academy.worldaml.com"
    : `https://worldaml.com/academy/${slug}`;
  const displayTitle = isAnnualPass
    ? "WorldAML Academy — Annual All-Access Pass"
    : courseTitle;
  const amountFmt =
    params.amountCents != null
      ? `${(params.amountCents / 100).toFixed(2)} ${(params.currency ?? "eur").toUpperCase()}`
      : null;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#ffffff;">
      <div style="background:#1e3a5f;padding:28px 32px;">
        <h1 style="color:#ffffff;margin:0;font-size:20px;font-weight:700;letter-spacing:0.5px;">WorldAML Academy</h1>
      </div>
      <div style="padding:28px 32px;color:#374151;font-size:15px;line-height:1.6;">
        <p>Hi there,</p>
        <p>We noticed that your recent checkout for <strong>${displayTitle}</strong>${amountFmt ? ` (${amountFmt})` : ""} did not complete — ${params.failureReason ?? "the checkout session expired before payment was confirmed"}.</p>
        <p>No charge was made, and no action is needed on your side unless you'd still like to subscribe. If you were having trouble completing the payment, we're happy to help.</p>
        <p style="margin:24px 0;">
          <a href="${retryUrl}" style="display:inline-block;background:#0d9488;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:6px;font-weight:600;font-size:14px;">
            Retry Checkout →
          </a>
        </p>
        <p><strong>Need help?</strong> Just reply to this email (our team at <a href="mailto:info@worldaml.com" style="color:#0d9488;">info@worldaml.com</a> is on copy) and let us know what happened — for example:</p>
        <ul style="padding-left:20px;margin:8px 0 16px;">
          <li>Card declined or 3DS verification failed</li>
          <li>Prefer a different payment method (bank transfer, invoice)</li>
          <li>Need a VAT-compliant invoice or want to pay in a different currency</li>
          <li>Interested in a team / multi-seat plan</li>
        </ul>
        <p>We'll get you sorted quickly so you can access the courses, certificates${isAnnualPass ? ", and the MLRO Pro Toolkit included with the Annual Pass" : ""}.</p>
        <p style="margin-top:28px;">Best regards,<br/>The WorldAML Team</p>
        <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
          Reference: ${params.sessionId ?? params.paymentIntentId ?? "—"} · ${new Date().toISOString()}
        </p>
      </div>
      <div style="padding:16px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#9ca3af;font-size:12px;margin:0;">WorldAML · info@worldaml.com</p>
      </div>
    </div>`;

  try {
    const resend = new Resend(apiKey);
    await resend.emails.send({
      from: "WorldAML Academy <academy@worldaml.com>",
      to: [params.toEmail],
      cc: ["info@worldaml.com"],
      reply_to: "info@worldaml.com",
      subject: `Trouble completing your ${isAnnualPass ? "Academy Annual Pass" : "Academy"} checkout? We can help`,
      html,
    });
    await params.supabase
      .from("academy_course_purchases")
      .update({ recovery_email_sent_at: new Date().toISOString() })
      .eq("id", row.id);
  } catch (err) {
    console.error("Failed to send customer recovery email:", err);
  }
}


serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
    apiVersion: "2024-06-20",
  });

  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!webhookSecret) {
    console.error("STRIPE_WEBHOOK_SECRET not set");
    return new Response(JSON.stringify({ error: "Webhook secret not configured" }), {
      status: 500, headers: corsHeaders,
    });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return new Response(JSON.stringify({ error: "Missing signature" }), {
      status: 400, headers: corsHeaders,
    });
  }

  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
  } catch (err: any) {
    console.error("Signature verification failed:", err.message);
    return new Response(JSON.stringify({ error: "Invalid signature" }), {
      status: 400, headers: corsHeaders,
    });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;

      // ---- Non-Academy product purchases (Suite / WorldAML / WorldID / WorldCompliance)
      // Notify compliance@infocreditgroup.com and send the buyer a branded thank-you.
      const productKey = (session.metadata?.product ?? "").toLowerCase();
      const NON_ACADEMY_PRODUCTS: Record<string, string> = {
        worldaml: "WorldAML Screening & Monitoring",
        suite: "WorldAML Compliance Suite",
        worldid: "WorldID — Identity Verification",
        worldcompliance: "LexisNexis WorldCompliance® Online",
      };
      if (productKey && NON_ACADEMY_PRODUCTS[productKey]) {
        const customerEmail =
          session.customer_details?.email ?? session.customer_email ?? null;
        const amountLabel =
          session.amount_total != null
            ? `${(session.amount_total / 100).toFixed(2)} ${(session.currency ?? "eur").toUpperCase()}`
            : null;

        // Idempotency: unique stripe_session_id — a duplicate delivery is a no-op.
        const { data: notifRow, error: notifErr } = await supabase
          .from("product_purchase_notifications")
          .insert({
            stripe_session_id: session.id,
            product: NON_ACADEMY_PRODUCTS[productKey],
            plan: session.metadata?.plan ?? null,
            customer_email: customerEmail,
            customer_name: session.customer_details?.name ?? null,
            amount_cents: session.amount_total ?? null,
            currency: session.currency ?? null,
            mode: session.mode ?? null,
          })
          .select("id")
          .maybeSingle();

        if (notifErr) {
          console.log("Purchase notification already recorded / insert skipped:", notifErr.message);
        } else if (customerEmail) {
          try {
            const res = await fetch(
              `${Deno.env.get("SUPABASE_URL")}/functions/v1/send-purchase-emails`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
                },
                body: JSON.stringify({
                  customer_email: customerEmail,
                  customer_name: session.customer_details?.name ?? null,
                  company: session.metadata?.company ?? null,
                  country: session.customer_details?.address?.country ?? null,
                  product: NON_ACADEMY_PRODUCTS[productKey],
                  plan: session.metadata?.plan ?? null,
                  amount_label: amountLabel,
                  billing:
                    session.mode === "subscription"
                      ? `${amountLabel ?? ""} (recurring)`.trim()
                      : amountLabel,
                  order_ref: session.id,
                  stripe_customer:
                    typeof session.customer === "string" ? session.customer : session.customer?.id ?? null,
                  stripe_session: session.id,
                  purchased_at: new Date().toISOString(),
                  attribution: session.metadata?.referral_code
                    ? `Partner referral code ${session.metadata.referral_code}`
                    : null,
                  admin_url: "https://worldaml.com/admin/dashboard",
                }),
              },
            );
            const ok = res.ok;
            const detail = ok ? null : await res.text();
            await supabase
              .from("product_purchase_notifications")
              .update({
                emails_sent_at: ok ? new Date().toISOString() : null,
                email_error: detail ? detail.slice(0, 500) : null,
              })
              .eq("id", notifRow?.id ?? "");
            if (!ok) console.error("send-purchase-emails failed:", detail);
          } catch (mailErr) {
            console.error("send-purchase-emails invoke error:", mailErr);
          }
        } else {
          console.warn("No customer email on non-academy session", session.id);
        }

        return new Response(JSON.stringify({ received: true, product: productKey }), {
          status: 200,
          headers: corsHeaders,
        });
      }

      const sessionId = session.id;

      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;

      const now = new Date();
      // Annual all-access pass → +12 months; single course → +1 month.
      const isAnnualPass = session.metadata?.kind === "annual_pass";
      const expiresAt = new Date(now);
      if (isAnnualPass) {
        expiresAt.setFullYear(expiresAt.getFullYear() + 1);
      } else {
        expiresAt.setMonth(expiresAt.getMonth() + 1);
      }

      const { data: updatedRows, error } = await supabase
        .from("academy_course_purchases")
        .update({
          status: "paid",
          stripe_payment_intent_id: paymentIntentId ?? null,
          paid_at: now.toISOString(),
          expires_at: expiresAt.toISOString(),
        })
        .eq("stripe_session_id", sessionId)
        .select("id");

      if (error) {
        console.error("Failed to mark purchases paid:", error);
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500, headers: corsHeaders,
        });
      }

      // Fallback: no pending rows existed for this session (e.g. Payment Link or
      // reissued checkout). Use session metadata to insert paid rows so the
      // buyer still gets access without manual reconciliation.
      if (!updatedRows || updatedRows.length === 0) {
        const metaUserId = session.metadata?.user_id ?? null;
        const metaSlugs = (session.metadata?.course_slugs ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (metaUserId && metaSlugs.length > 0) {
          const total = session.amount_total ?? 0;
          const perRow = Math.round(total / metaSlugs.length);
          let allocated = 0;
          const rows = metaSlugs.map((slug, idx) => {
            const amount =
              idx === metaSlugs.length - 1 ? total - allocated : perRow;
            allocated += perRow;
            return {
              user_id: metaUserId,
              course_slug: slug,
              amount_cents: amount,
              currency: session.currency ?? "eur",
              status: "paid",
              stripe_session_id: sessionId,
              stripe_payment_intent_id: paymentIntentId ?? null,
              paid_at: now.toISOString(),
              expires_at: expiresAt.toISOString(),
            };
          });
          const { error: insertErr } = await supabase
            .from("academy_course_purchases")
            .insert(rows);
          if (insertErr) {
            console.error("Fallback insert for payment-link purchase failed:", insertErr);
          } else {
            console.log("Inserted paid rows from session metadata", { sessionId, slugs: metaSlugs });
          }
        }
      }

      // Partner referral conversion: mark the referral converted and record
      // the order value so both the partner portal and admin see the outcome.
      const refPartnerId = session.metadata?.referral_partner_id ?? null;
      const refCode = session.metadata?.referral_code ?? null;
      if (refPartnerId && refCode) {
        const buyerEmail = (
          session.customer_details?.email ?? session.customer_email ?? ""
        ).toLowerCase() || null;
        const conversionValue = (session.amount_total ?? 0) / 100;
        try {
          let q = supabase
            .from("referrals")
            .update({
              status: "converted",
              converted_at: now.toISOString(),
              conversion_value: conversionValue,
            })
            .eq("partner_id", refPartnerId)
            .eq("source", "academy-checkout");
          if (buyerEmail) q = q.eq("referred_email", buyerEmail);
          const { data: convRows } = await q.select("id");
          if (!convRows || convRows.length === 0) {
            await supabase.from("referrals").insert({
              partner_id: refPartnerId,
              referral_code_used: refCode,
              referred_email: buyerEmail,
              status: "converted",
              converted_at: now.toISOString(),
              conversion_value: conversionValue,
              source: "academy-checkout",
            });
          }
        } catch (refErr) {
          console.error("Referral conversion update failed:", refErr);
        }
      }


      // Guest checkout: send a magic link so the buyer can claim their account
      // and access the courses they just paid for.
      const isGuest = session.metadata?.is_guest === "1";
      const guestEmail =
        session.customer_details?.email ?? session.customer_email ?? null;
      if (isGuest && guestEmail) {
        try {
          const { data: linkData, error: linkErr } = await supabase.auth.admin.generateLink({
            type: "magiclink",
            email: guestEmail,
            options: { redirectTo: "https://worldaml.com/academy" },
          });
          const actionLink = linkData?.properties?.action_link;
          const apiKey = Deno.env.get("RESEND_API_KEY");
          if (!linkErr && actionLink && apiKey) {
            const resend = new Resend(apiKey);
            const html = `
              <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;">
                <h2 style="margin:0 0 12px;">Thanks for your purchase</h2>
                <p style="margin:0 0 16px;line-height:1.55;">
                  Your WorldAML Academy access is ready. Click the secure link below to sign in and start learning — no password needed.
                </p>
                <p style="margin:0 0 24px;">
                  <a href="${actionLink}"
                     style="display:inline-block;background:#0d9488;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:6px;">
                    Access my courses
                  </a>
                </p>
                <p style="margin:0 0 8px;font-size:13px;color:#475569;line-height:1.55;">
                  This link is single-use and expires shortly. Once signed in you can set a password from your account settings.
                </p>
                <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;" />
                <p style="margin:0;font-size:12px;color:#94a3b8;line-height:1.5;">
                  Sent because a purchase was completed on worldaml.com with this email address.
                </p>
              </div>`;
            await resend.emails.send({
              from: FROM_EMAIL,
              to: [guestEmail],
              subject: "Your WorldAML Academy access — sign in to start",
              html,
            });
          } else if (linkErr) {
            console.error("generateLink failed for guest:", linkErr);
          }
        } catch (err) {
          console.error("Guest claim-account email failed:", err);
        }
      }

      // Signed-in buyers: send a thank-you email linking straight to their courses.
      if (!isGuest) {
        try {
          const apiKey = Deno.env.get("RESEND_API_KEY");
          const { data: purchasedRows } = await supabase
            .from("academy_course_purchases")
            .select("course_slug,user_id")
            .eq("stripe_session_id", sessionId);

          const slugs = (purchasedRows ?? [])
            .map((r: any) => r.course_slug as string)
            .filter((s: string) => !!s && s !== "__annual_pass__");
          const buyerId = (purchasedRows ?? [])[0]?.user_id ?? session.metadata?.user_id ?? null;

          let buyerEmail: string | null =
            session.customer_details?.email ?? session.customer_email ?? null;
          if (!buyerEmail && buyerId) {
            const { data: profile } = await supabase
              .from("profiles")
              .select("email")
              .eq("id", buyerId)
              .maybeSingle();
            buyerEmail = (profile as any)?.email ?? null;
          }

          if (apiKey && buyerEmail) {
            const primary = isAnnualPass
              ? "https://worldaml.com/academy"
              : slugs.length === 1
                ? `https://worldaml.com/academy/${slugs[0]}`
                : "https://worldaml.com/academy";
            const list = isAnnualPass
              ? `<li style="margin:0 0 6px;">Annual All-Access Pass — every Academy course for 12 months</li>`
              : slugs
                  .map(
                    (s) =>
                      `<li style="margin:0 0 6px;"><a href="https://worldaml.com/academy/${s}" style="color:#0d9488;">${s.replace(/-/g, " ")}</a></li>`,
                  )
                  .join("");
            const resend = new Resend(apiKey);
            await resend.emails.send({
              from: FROM_EMAIL,
              to: [buyerEmail],
              subject: "Thank you for your purchase — your Academy course is ready",
              html: `
              <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;">
                <h2 style="margin:0 0 12px;">Thank you for your purchase</h2>
                <p style="margin:0 0 16px;line-height:1.55;">Your access is active. You can start straight away:</p>
                <ul style="margin:0 0 20px;padding-left:18px;line-height:1.55;">${list}</ul>
                <p style="margin:0 0 24px;">
                  <a href="${primary}" style="display:inline-block;background:#0d9488;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:6px;">Go to my course</a>
                </p>
                <p style="margin:0 0 8px;font-size:13px;color:#475569;line-height:1.55;">
                  Complete all modules and pass the final quiz (80%) to unlock your CPD certificate. Certificates are yours to keep permanently.
                </p>
                <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;" />
                <p style="margin:0;font-size:12px;color:#94a3b8;line-height:1.5;">
                  Questions? Reply to this email or contact WORLDAMLINFOCREDIT@infocreditgroup.com.
                </p>
              </div>`,
            });
          }
        } catch (err) {
          console.error("Purchase thank-you email failed:", err);
        }
      }
    }

    if (event.type === "charge.refunded") {
      const charge = event.data.object as Stripe.Charge;
      const paymentIntentId =
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id;
      if (paymentIntentId) {
        const { error } = await supabase
          .from("academy_course_purchases")
          .update({ status: "refunded", expires_at: null })
          .eq("stripe_payment_intent_id", paymentIntentId);
        if (error) console.error("Failed to mark refunded:", error);
      }
    }

    if (
      event.type === "checkout.session.expired" ||
      event.type === "checkout.session.async_payment_failed"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      const sessionId = session.id;

      // Fetch existing purchase row for context
      const { data: purchase } = await supabase
        .from("academy_course_purchases")
        .select("course_slug,user_id,amount_cents,currency,status")
        .eq("stripe_session_id", sessionId)
        .maybeSingle();

      const sessionPaymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id ?? null;

      // "failed" only when a payment was really attempted; a checkout the
      // visitor simply left is "expired" (abandoned) and raises no alert.
      const { paymentAttempted: paymentWasAttempted, status: unfinishedStatus } =
        unfinishedCheckoutOutcome(event.type, sessionPaymentIntentId);

      // Only touch rows that aren't already paid
      if (!purchase || purchase.status !== "paid") {
        const { error } = await supabase
          .from("academy_course_purchases")
          .update({
            status: unfinishedStatus,
            ...(sessionPaymentIntentId ? { stripe_payment_intent_id: sessionPaymentIntentId } : {}),
          })
          .eq("stripe_session_id", sessionId)
          .neq("status", "paid");
        if (error) console.error(`Failed to mark purchase ${unfinishedStatus}:`, error);
      }

      const customerEmail =
        session.customer_details?.email ?? session.customer_email ?? null;

      if (paymentWasAttempted) {
        await notifyAdminPaymentIssue({
          eventType: event.type,
          sessionId,
          paymentIntentId: sessionPaymentIntentId,
          customerEmail,
          amount: session.amount_total ?? purchase?.amount_cents ?? null,
          currency: session.currency ?? purchase?.currency ?? null,
          courseSlug: purchase?.course_slug ?? null,
          reason:
            event.type === "checkout.session.expired"
              ? "Checkout session expired before payment completed"
              : "Asynchronous payment failed",
        });
      } else {
        console.log(
          `Skipping admin alert for abandoned checkout ${sessionId} (no payment attempt, customer=${customerEmail ?? "unknown"})`
        );
      }


      await sendCustomerRecoveryEmail({
        supabase,
        sessionId,
        paymentIntentId:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id ?? null,
        toEmail: customerEmail,
        courseSlug: purchase?.course_slug ?? null,
        amountCents: session.amount_total ?? purchase?.amount_cents ?? null,
        currency: session.currency ?? purchase?.currency ?? null,
        failureReason:
          event.type === "checkout.session.expired"
            ? "the checkout session expired before payment completed"
            : "the asynchronous payment failed",
      });
    }

    if (event.type === "payment_intent.payment_failed") {
      const pi = event.data.object as Stripe.PaymentIntent;
      const paymentIntentId = pi.id;

      const { data: purchase } = await supabase
        .from("academy_course_purchases")
        .select("course_slug,stripe_session_id,amount_cents,currency,status")
        .eq("stripe_payment_intent_id", paymentIntentId)
        .maybeSingle();

      if (purchase && purchase.status !== "paid") {
        const { error } = await supabase
          .from("academy_course_purchases")
          .update({ status: "failed" })
          .eq("stripe_payment_intent_id", paymentIntentId)
          .neq("status", "paid");
        if (error) console.error("Failed to mark PI failed:", error);
      }

      // Resolve a customer email: prefer receipt_email, else look up profile by user_id
      let customerEmail: string | null = pi.receipt_email ?? null;
      if (!customerEmail) {
        const { data: row } = await supabase
          .from("academy_course_purchases")
          .select("user_id")
          .eq("stripe_payment_intent_id", paymentIntentId)
          .maybeSingle();
        if (row?.user_id) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("email")
            .eq("user_id", row.user_id)
            .maybeSingle();
          customerEmail = profile?.email ?? null;
        }
      }

      const failureReason =
        pi.last_payment_error?.message ??
        pi.last_payment_error?.code ??
        "Payment intent failed";

      await notifyAdminPaymentIssue({
        eventType: event.type,
        sessionId: purchase?.stripe_session_id ?? null,
        paymentIntentId,
        customerEmail,
        amount: pi.amount ?? purchase?.amount_cents ?? null,
        currency: pi.currency ?? purchase?.currency ?? null,
        courseSlug: purchase?.course_slug ?? null,
        reason: failureReason,
      });

      await sendCustomerRecoveryEmail({
        supabase,
        sessionId: purchase?.stripe_session_id ?? null,
        paymentIntentId,
        toEmail: customerEmail,
        courseSlug: purchase?.course_slug ?? null,
        amountCents: pi.amount ?? purchase?.amount_cents ?? null,
        currency: pi.currency ?? purchase?.currency ?? null,
        failureReason,
      });
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("Webhook handler error:", err);
    return new Response(JSON.stringify({ error: err?.message ?? "Internal error" }), {
      status: 500, headers: corsHeaders,
    });
  }
});

