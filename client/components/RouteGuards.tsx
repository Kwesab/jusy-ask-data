import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { getSignedInUser } from "@/utils/session";

type GuardProps = { children: ReactNode };

const getUser = (): any => getSignedInUser();

/** Any signed-in user */
export function RequireAuth({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <>{children}</>;
}

/** Super-admin or admin */
export function RequireAdmin({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (user.role !== "admin" && user.role !== "super-admin")
    return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/** Super-admin only */
export function RequireSuperAdmin({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (user.role !== "super-admin")
    return <Navigate to="/admin" replace />;
  return <>{children}</>;
}

/** Finance Officer — can also be accessed by admin/super-admin */
export function RequireFinance({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  const allowed = ["super-admin", "admin", "finance"];
  if (!allowed.includes(user.role))
    return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/** Customer Support — can also be accessed by admin/super-admin */
export function RequireSupport({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  const allowed = ["super-admin", "admin", "support", "finance"];
  if (!allowed.includes(user.role))
    return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/** Agent (agent, sub-agent, or legacy vip/premium tier) */
export function RequireAgent({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  const isAgent =
    user.role === "agent" ||
    user.role === "sub-agent" ||
    user.tier === "vip" ||
    user.tier === "premium";
  if (!isAgent) return <Navigate to="/dashboard" replace />;
  if (user.role === "agent" && user.is_setup_complete === false && location.pathname !== "/agent-setup")
    return <Navigate to="/agent-setup" replace />;
  return <>{children}</>;
}

export function isUserAgent(user: any): boolean {
  if (!user) return false;
  return (
    user.role === "agent" ||
    user.role === "sub-agent" ||
    user.tier === "vip" ||
    user.tier === "premium"
  );
}

export function isStaffRole(user: any): boolean {
  if (!user) return false;
  return ["super-admin", "admin", "finance", "support"].includes(user.role);
}

export function RequireAgentSetup({ children }: GuardProps) {
  const user = getUser();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (user.role !== "agent" && user.role !== "sub-agent")
    return <Navigate to="/dashboard" replace />;
  if (
    user.role === "agent" &&
    user.is_setup_complete === false &&
    location.pathname !== "/agent-setup"
  ) return <Navigate to="/agent-setup" replace state={{ from: location }} />;
  return <>{children}</>;
}
