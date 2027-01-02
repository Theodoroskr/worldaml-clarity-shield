// Extra Screening allowances (searches / monitored entities) bought on top of a
// paid plan. Pure helpers plus the single crediting routine shared by the
// purchase function and the Stripe webhook, so a paid pack is credited once.
// deno-lint-ignore-file no-explicit-any

export const EXTRA_SESSION_KIND = "screening_extra";
export type ExtraKind = "searches" | "monitoring";

export interface ScreeningAccessState {
  status?: string | null;
  plan?: string | null;
  current_period_end?: string | null;
}

/** Extra packs top up a paid plan: never a free demo, a trial or a lapsed plan. */
export function canBuyExtras(access: ScreeningAccessState | null | undefined, now: Date = new Date()): boolean {
  if (!access || access.status !== "active") return false;
  const plan = String(access.plan ?? "").trim().toLowerCase();
  if (!plan || plan === "demo" || plan === "trial" || plan === "admin") return false;
  if (access.current_period_end && new Date(access.current_period_end) <= now) return false;
  return true;
}

/** An extra lasts until the current plan year ends; without one, 12 months. */
export function extraExpiry(periodEnd: string | null | undefined, now: Date = new Date()): string {
  if (periodEnd && new Date(periodEnd) > now) return new Date(periodEnd).toISOString();
  const end = new Date(now);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return end.toISOString();
}

export interface PaidExtra {
  organisationId: string;
  userId: string;
  packKey: string;
  kind: ExtraKind;
  quantity: number;
  amountCents: number;
  currency: string;
}

/**
 * Reads a Stripe checkout session and returns what was bought only when the
 * money has arrived: complete AND paid, one-off payment, created by our own
 * checkout for exactly the price recorded at the time.
 */
export function paidExtraSession(session: any): PaidExtra | null {
  if (!session || session.mode !== "payment") return null;
  if (session.status !== "complete" || session.payment_status !== "paid") return null;
  const m = session.metadata ?? {};
  if (m.kind !== EXTRA_SESSION_KIND) return null;
  const quantity = Number(m.quantity);
  const price = Number(m.price_cents);
  if (m.pack_kind !== "searches" && m.pack_kind !== "monitoring") return null;
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  if (!Number.isInteger(price) || price < 1 || session.amount_subtotal !== price) return null;
  if (!m.organisation_id || !m.user_id || !m.pack_key) return null;
  return {
    organisationId: String(m.organisation_id),
    userId: String(m.user_id),
    packKey: String(m.pack_key),
    kind: m.pack_kind,
    quantity,
    amountCents: price,
    currency: String(session.currency ?? "eur").toLowerCase(),
  };
}

/** Credits a paid pack exactly once per checkout session. */
export async function creditExtraPack(admin: any, session: any, now: Date = new Date()): Promise<"credited" | "already" | "not_paid"> {
  const paid = paidExtraSession(session);
  if (!paid) return "not_paid";

  const { data: access } = await admin
    .from("product_access")
    .select("current_period_end")
    .eq("organisation_id", paid.organisationId)
    .eq("product", "screening")
    .maybeSingle();

  const { error } = await admin.from("screening_quota_extras").insert({
    organisation_id: paid.organisationId,
    kind: paid.kind,
    quantity: paid.quantity,
    source: "purchase",
    pack_key: paid.packKey,
    amount_cents: paid.amountCents,
    currency: paid.currency,
    stripe_session_id: session.id,
    created_by: paid.userId,
    expires_at: extraExpiry(access?.current_period_end ?? null, now),
  });
  if (error) {
    if (error.code === "23505") return "already";
    throw error;
  }

  // Let the owner know about the sale (best effort, never blocks the credit).
  try {
    await admin.from("product_purchase_notifications").insert({
      product: "WorldAML Screening & Monitoring — extra pack",
      plan: paid.packKey,
      customer_email: session.customer_details?.email ?? session.customer_email ?? null,
      amount_cents: session.amount_total ?? paid.amountCents,
      currency: paid.currency,
      stripe_session_id: session.id,
      mode: "payment",
    });
  } catch (_) { /* non-fatal */ }
  return "credited";
}

/** A full refund or any dispute takes the money back, so the extra goes too. */
export function chargeReversed(eventType: string, object: any): boolean {
  if (eventType === "charge.dispute.created") return true;
  if (eventType !== "charge.refunded") return false;
  const captured = Number(object?.amount_captured ?? object?.amount ?? 0);
  return object?.refunded === true || (captured > 0 && Number(object?.amount_refunded ?? 0) >= captured);
}

/**
 * Withdraws the extra allowance bought by a payment that was refunded or
 * disputed. Returns how many allowances were withdrawn.
 */
export async function withdrawReversedExtra(admin: any, stripe: any, paymentIntentId: string | null, reason: string): Promise<number> {
  if (!paymentIntentId) return 0;
  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 5 });
  const ids = (sessions?.data ?? [])
    .filter((s: any) => s?.metadata?.kind === EXTRA_SESSION_KIND)
    .map((s: any) => s.id);
  if (!ids.length) return 0;
  const { data, error } = await admin
    .from("screening_quota_extras")
    .update({ revoked_at: new Date().toISOString(), note: reason })
    .in("stripe_session_id", ids)
    .is("revoked_at", null)
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}
