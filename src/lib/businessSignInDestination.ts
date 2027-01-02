/** Navigation only: the destination's existing access guards still apply. */
export function businessSignInDestination(next: string | null, hasSuiteAccess: boolean): string {
  if (next && next.startsWith("/") && !next.startsWith("//") && !/[\\\s]/.test(next)) {
    const path = new URL(next, "https://worldaml.com").pathname;
    if (path !== "/business/login" && path !== "/business/login/") return next;
  }
  return hasSuiteAccess ? "/suite" : "/business/dashboard";
}