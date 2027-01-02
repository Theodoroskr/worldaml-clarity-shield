// Which company a Screening purchase belongs to. A buyer who already belongs to
// a company may only buy or activate a plan for one they administer; paying
// never turns an ordinary team member into that company's administrator.

export interface OrgMembership { organization_id: string; role: string | null }

export const ORG_ADMIN_REQUIRED =
  "Only your company's administrator can buy or activate a Screening plan. Ask them to complete the purchase.";

export function resolveBuyerOrg(memberships: OrgMembership[] | null | undefined): { orgId: string | null; refused: boolean } {
  const list = memberships ?? [];
  const adminOf = list.find((m) => m.role === "admin");
  if (adminOf) return { orgId: adminOf.organization_id, refused: false };
  return { orgId: null, refused: list.length > 0 };
}
