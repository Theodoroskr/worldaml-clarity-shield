import { canonicalAcademyCourseSlug, purchaseSlugsForCourse } from "../_shared/academyCourseAliases.ts";
import { GUEST_SIGN_IN_REQUIRED, isUnclaimedGuestAccount } from "../_shared/guestCheckout.ts";
// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { recordReferral, resolvePartnerByCode } from "../_shared/referral.ts";
import { hasProvenEmail, safeOrigin } from "../_shared/security.ts";


const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// FX rates — keep in sync with src/lib/academyFx.ts
const RATES: Record<string, number> = { eur: 1, usd: 1.08, gbp: 0.86, inr: 90 };

// PPP overrides for INR (Stripe minor units = paise). Keep in sync with src/lib/academyFx.ts
const INR_PPP_OVERRIDES: Record<number, number> = {
  2900: 99900,  // €29 → ₹999
  4900: 169900, // €49 → ₹1,699
};

// Pricing — keep in sync with src/data/academyPricing.ts
// stripeProductId is required for a course to be purchasable.
const PRICING: Record<string, { eurCents: number; stripeProductId: string }> = {
  "kyc-customer-due-diligence": { eurCents: 2900, stripeProductId: "prod_UNtNyYF6HC7Osp" },
  "aml-europe": { eurCents: 2900, stripeProductId: "prod_UNtOIK9w7fRxZy" },
  "aml-gcc-mena": { eurCents: 2900, stripeProductId: "prod_UNtPKlfpEfKIP6" },
  "aml-asia-pacific": { eurCents: 2900, stripeProductId: "prod_UNtWobcmrPAJU3" },
  "aml-americas": { eurCents: 2900, stripeProductId: "prod_URCbOPZTOUEZGi" },
  "aml-africa": { eurCents: 2900, stripeProductId: "prod_URCbXpPRQb1nNV" },
  "aml-cis": { eurCents: 2900, stripeProductId: "prod_URCc2U8EkGSsSO" },
  "pep-screening-edd": { eurCents: 2900, stripeProductId: "prod_URCcOUYeCwnyjF" },
  "adverse-media-intelligence": { eurCents: 2900, stripeProductId: "prod_URCcuWwRKR6w2T" },
  "beneficial-ownership": { eurCents: 2900, stripeProductId: "prod_URCcNXPR9xIxu5" },
  "beneficial-ownership-ubo-transparency": { eurCents: 2900, stripeProductId: "prod_URCcLmKpBK20zV" },
  "transaction-monitoring-sar": { eurCents: 2900, stripeProductId: "prod_URCdenMZN0nNw8" },
  "risk-based-approach": { eurCents: 2900, stripeProductId: "prod_URCdnPTBqo5gbh" },
  "international-sanctions-compliance": { eurCents: 2900, stripeProductId: "prod_URCdkCCDtRRWyC" },
  "crypto-aml": { eurCents: 4900, stripeProductId: "prod_URCdSqTbYEbrFg" },
  "crypto-aml-essentials": { eurCents: 4900, stripeProductId: "prod_URCdNRdfGf9gXK" },
};

const FREE_COURSES = new Set(["aml-fundamentals", "sanctions-screening-essentials"]);

const computeDiscountPct = (count: number) => (count >= 3 ? 10 : count === 2 ? 5 : 0);
const convert = (eurCents: number, currency: string) => {
  if (currency === "inr") {
    return INR_PPP_OVERRIDES[eurCents] ?? Math.round(eurCents * RATES.inr);
  }
  return Math.round(eurCents * (RATES[currency] ?? 1));
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
    );
    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // ----- Input -----
    const body = await req.json().catch(() => ({}));
    const courseSlugs: string[] = Array.isArray(body?.courseSlugs) ? body.courseSlugs : [];
    const currency: string = (body?.currency ?? "eur").toLowerCase();
    const guestEmailRaw: string | undefined =
      typeof body?.guestEmail === "string" ? body.guestEmail.trim().toLowerCase() : undefined;
    const referralPartner = await resolvePartnerByCode(serviceClient, body?.referralCode);


    if (courseSlugs.length === 0) return json({ error: "No courses provided" }, 400);
    if (!RATES[currency]) return json({ error: "Unsupported currency" }, 400);

    // Dedupe early
    const unique = Array.from(new Set(courseSlugs));
    for (const slug of unique) {
      if (FREE_COURSES.has(slug)) {
        return json({ error: `${slug} is a free course and cannot be purchased.` }, 400);
      }
    }

    // ----- Resolve user: authenticated or guest -----
    let userId: string | undefined;
    let userEmail: string | undefined;
    let isGuest = false;
    // Guests type their email without proving it, so it never selects an
    // existing Stripe customer; Stripe creates the customer at checkout.
    let emailProven = false;

    const authHeader = req.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.replace("Bearer ", "");
      const { data: userData } = await supabase.auth.getUser(token);
      if (userData?.user) {
        userId = userData.user.id;
        userEmail = userData.user.email ?? undefined;
        emailProven = hasProvenEmail(userData.user);
      }
    }

    if (!userId) {
      if (!guestEmailRaw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmailRaw)) {
        return json({ error: "A valid email is required to check out." }, 400);
      }
      isGuest = true;
      userEmail = guestEmailRaw;

      // Find existing auth user by email; create if missing.
      const findByEmail = async (email: string) => {
        // Page through up to 5000 users (50 pages × 100). Adjust if userbase grows.
        for (let page = 1; page <= 50; page++) {
          const { data, error } = await serviceClient.auth.admin.listUsers({ page, perPage: 100 });
          if (error || !data?.users?.length) return null;
          const hit = data.users.find((u) => u.email?.toLowerCase() === email);
          if (hit) return hit;
          if (data.users.length < 100) return null;
        }
        return null;
      };

      let user = await findByEmail(guestEmailRaw);

      // Never attach a purchase to an account the visitor has not proven is theirs.

      if (user && !isUnclaimedGuestAccount(user)) {

        return json({ error: GUEST_SIGN_IN_REQUIRED, code: "sign_in_required" }, 200);

      }
      if (!user) {
        const created = await serviceClient.auth.admin.createUser({
          email: guestEmailRaw,
          email_confirm: false,
          user_metadata: { source: "academy_guest_checkout" },
        });
        if (created.error) {
          // Race: another request may have created it; re-check
          user = await findByEmail(guestEmailRaw);
          if (user && !isUnclaimedGuestAccount(user)) {
            return json({ error: GUEST_SIGN_IN_REQUIRED, code: "sign_in_required" }, 200);
          }
          if (!user) {
            console.error("createUser failed:", created.error);
            return json({ error: "Could not start checkout. Please try signing in instead." }, 500);
          }
        } else {
          user = created.data.user!;
        }
      }
      userId = user.id;
    }

    // Load DB-managed course pricing (overrides hardcoded PRICING when present)
    const { data: dbCourses } = await serviceClient
      .from("academy_courses")
      .select("slug, price_eur_cents, stripe_product_id, stripe_price_id, is_published")
      .in("slug", unique);

    const dbBySlug = new Map<string, any>((dbCourses ?? []).map((c: any) => [c.slug, c]));

    // Resolve pricing per slug (DB first, then hardcoded fallback)
    const resolved: Record<string, { eurCents: number; stripeProductId: string; stripePriceId?: string }> = {};
    for (const slug of unique) {
      const db = dbBySlug.get(slug);
      if (db && db.is_published === false) {
        return json({ error: `${slug} is not currently available.` }, 400);
      }
      if (db?.stripe_product_id && db?.price_eur_cents > 0) {
        resolved[slug] = {
          eurCents: db.price_eur_cents,
          stripeProductId: db.stripe_product_id,
          stripePriceId: db.stripe_price_id ?? undefined,
        };
        continue;
      }
      const fallback = PRICING[slug];
      if (!fallback) return json({ error: `Unknown course: ${slug}` }, 400);
      if (!fallback.stripeProductId) {
        return json({ error: `${slug} is not yet available for purchase.` }, 400);
      }
      resolved[slug] = { eurCents: fallback.eurCents, stripeProductId: fallback.stripeProductId };
    }

    // Drop courses the user already has active access to
    // Guests are not verified owners of the email, so never reveal their purchases.
    const { data: existing } = isGuest ? { data: [] as any[] } : await serviceClient
      .from("academy_course_purchases")
      .select("course_slug, expires_at")
      .eq("user_id", userId)
      .eq("status", "paid")
      .in("course_slug", [...new Set(unique.flatMap(purchaseSlugsForCourse))]);

    const now = Date.now();
    const activeSlugs = new Set(
      (existing ?? [])
        .filter((r: any) => !r.expires_at || new Date(r.expires_at).getTime() > now)
        .map((r: any) => canonicalAcademyCourseSlug(r.course_slug as string)),
    );
    const slugsToBuy = unique.filter((s) => !activeSlugs.has(s));
    if (slugsToBuy.length === 0) {
      return json({ error: "You already have active access to all selected courses." }, 400);
    }

    // ----- Stripe -----
    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
      apiVersion: "2024-06-20",
    });

    // Find or create a Stripe customer for this user
    let customerId: string | undefined;
    if (userEmail && !isGuest && emailProven) {
      const customers = await stripe.customers.list({ email: userEmail, limit: 1 });
      customerId = customers.data[0]?.id;
    }

    // Build line items
    const lineItems = slugsToBuy.map((slug) => {
      const { eurCents, stripeProductId } = resolved[slug];
      const unitAmount = convert(eurCents, currency);
      return {
        quantity: 1,
        price_data: {
          currency,
          unit_amount: unitAmount,
          product: stripeProductId,
        },
      };
    });

    // Bundle discount (single coupon for the whole basket)
    const discountPct = computeDiscountPct(slugsToBuy.length);
    let discounts: { coupon: string }[] | undefined;
    if (discountPct > 0) {
      const coupon = await stripe.coupons.create({
        percent_off: discountPct,
        duration: "once",
        name: `${discountPct}% bundle discount`,
        max_redemptions: 1,
      });
      discounts = [{ coupon: coupon.id }];
    }

    const origin = safeOrigin(req, "https://www.worldaml.com");
    // Optional in-portal return path (dashboard checkout). Only same-origin
    // /dashboard paths are honoured to avoid open-redirects.
    const rawReturn = typeof body?.returnPath === "string" ? body.returnPath : "";
    const returnPath = /^\/dashboard(\/[A-Za-z0-9\-_/?=&]*)?$/.test(rawReturn) ? rawReturn : "";


    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      customer_email: customerId ? undefined : userEmail,
      line_items: lineItems,
      discounts,
      success_url: returnPath
        ? `${origin}${returnPath}${returnPath.includes("?") ? "&" : "?"}purchase=success`
        : slugsToBuy.length === 1
          ? `${origin}/academy/${slugsToBuy[0]}?purchase=success`
          : `${origin}/academy?purchase=success`,
      cancel_url: returnPath
        ? `${origin}${returnPath}${returnPath.includes("?") ? "&" : "?"}purchase=cancelled`
        : `${origin}/academy?purchase=cancelled`,
      metadata: {
        user_id: userId,
        course_slugs: slugsToBuy.join(","),
        discount_pct: String(discountPct),
        is_guest: isGuest ? "1" : "0",
        ...(referralPartner
          ? {
              referral_code: referralPartner.referral_code,
              referral_partner_id: referralPartner.partner_id,
            }
          : {}),
      },
    });

    // Attribute the basket to the partner immediately so it appears in both
    // the partner portal and the admin referral view, even if payment fails.
    if (referralPartner) {
      await recordReferral(serviceClient, {
        partner: referralPartner,
        email: userEmail,
        source: "academy-checkout",
        status: "signed_up",
      });
    }


    // Insert pending rows (one per course) sharing the session id
    const subtotalCents = slugsToBuy.reduce(
      (sum, slug) => sum + convert(resolved[slug].eurCents, currency),
      0,
    );
    const totalAfterDiscount = Math.round(subtotalCents * (1 - discountPct / 100));

    // Distribute discount proportionally; absorb any rounding remainder on the last row
    let allocated = 0;
    const rows = slugsToBuy.map((slug, idx) => {
      const lineCents = convert(resolved[slug].eurCents, currency);
      let chargeable: number;
      if (idx === slugsToBuy.length - 1) {
        chargeable = totalAfterDiscount - allocated;
      } else {
        chargeable = Math.round(lineCents * (totalAfterDiscount / subtotalCents));
        allocated += chargeable;
      }
      return {
        user_id: userId,
        course_slug: slug,
        amount_cents: chargeable,
        currency,
        status: "pending",
        stripe_session_id: session.id,
      };
    });

    // Guests have not proven they own the email, so no purchase record is
    // written against that account until Stripe confirms payment (the webhook
    // creates the paid rows from session metadata).
    const { error: insertErr } = isGuest
      ? { error: null }
      : await serviceClient
          .from("academy_course_purchases")
          .insert(rows);
    if (insertErr) {
      console.error("Failed to insert pending rows:", insertErr);
      // Don't block — webhook will reconcile via session.id, but log loudly
    }

    return json({ url: session.url });
  } catch (err: any) {
    console.error("create-academy-checkout error:", err);
    return json({ error: err?.message ?? "Internal error" }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
