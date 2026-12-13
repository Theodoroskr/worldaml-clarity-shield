// Pure helpers (no runtime APIs) for handling personal data safely.
// deno-lint-ignore-file no-explicit-any

/** Mask an email address for diagnostics so full addresses never reach logs. */
export function maskEmail(email: unknown): string {
  const e = String(email ?? "").trim();
  const at = e.lastIndexOf("@");
  if (at < 1) return e ? "***" : "";
  const domain = e.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${e[0]}***@${domain[0] ?? ""}***${tld}`;
}

/**
 * True when the signed-in user has demonstrably controlled their mailbox:
 * they signed in through a verified identity provider (e.g. Google) or
 * accepted an emailed invitation link. A plain password sign-up does not
 * prove ownership of the address, so it must never be used on its own to
 * pick up records (such as a Stripe customer) that are keyed by email.
 */
export function hasProvenEmail(user: any): boolean {
  if (!user?.email) return false;
  const providers: string[] = Array.isArray(user.app_metadata?.providers)
    ? user.app_metadata.providers
    : user.app_metadata?.provider ? [user.app_metadata.provider] : [];
  if (providers.some((p) => p && p !== "email" && p !== "phone")) return true;
  const identities: any[] = Array.isArray(user.identities) ? user.identities : [];
  if (identities.some((i) => i?.provider && i.provider !== "email" && i.provider !== "phone")) return true;
  return !!user.invited_at && !!user.email_confirmed_at;
}

/** Keep a human name printable in an email: no links, markup or long text. */
export function safePersonName(value: unknown, max = 60): string {
  return String(value ?? "")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/[^\p{L}\p{M}\p{N} .,'’&()\-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
