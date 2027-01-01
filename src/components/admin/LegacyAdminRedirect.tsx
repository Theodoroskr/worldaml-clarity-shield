import { Navigate, useLocation } from "react-router-dom";
import { ADMIN_AREAS, resolveAdminPath } from "@/lib/adminAreas";

/** Sends an old /admin/... Academy address to its page in Academy Admin. */
export default function LegacyAdminRedirect() {
  const { pathname, search, hash } = useLocation();
  const target = resolveAdminPath(pathname);
  const to = target === pathname ? ADMIN_AREAS.academy.home : `${target}${search}${hash}`;
  return <Navigate to={to} replace />;
}
