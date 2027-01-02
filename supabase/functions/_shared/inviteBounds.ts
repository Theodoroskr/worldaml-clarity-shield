// Invitations into an existing client company go to that company's own email
// domain. Any other address needs the administrator's explicit confirmation,
// which is written to the audit trail.

export const emailDomain = (email: string | null | undefined) =>
  String(email ?? "").trim().toLowerCase().split("@")[1] ?? "";

export function isInviteWithinCompany(email: string, companyEmails: (string | null | undefined)[]): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;
  return companyEmails.some((e) => emailDomain(e) === domain);
}
