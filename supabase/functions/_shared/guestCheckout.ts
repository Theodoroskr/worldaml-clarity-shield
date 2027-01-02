// Guest Academy checkout: a typed email proves nothing, so it may only reuse an
// account nobody has claimed yet (created by an earlier guest checkout and never
// signed in). Any other existing account must sign in to buy.
// deno-lint-ignore-file no-explicit-any

export const GUEST_SIGN_IN_REQUIRED =
  "An account already exists for this email. Please sign in to complete your purchase.";

export function isUnclaimedGuestAccount(user: any): boolean {
  if (!user) return false;
  const source = String(user.user_metadata?.source ?? "");
  if (!/^academy_(annual_)?guest_checkout$/.test(source)) return false;
  return !user.last_sign_in_at && !user.email_confirmed_at;
}
