import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "../context/AuthContext";
import { Spinner } from "./ui";

export default function ProtectedRoute({ role, children }: { role: "resident" | "host"; children: ReactNode }) {
  const { user, ready } = useAuth();
  const location = useLocation();

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-void">
        <div className="flex flex-col items-center gap-3 text-sm text-muted">
          <Spinner size={26} />
          Checking your session…
        </div>
      </div>
    );
  }
  if (!user) {
    const loginPath = role === "host" ? "/host/login" : "/login";
    return <Navigate to={loginPath} replace state={{ from: location.pathname + location.search }} />;
  }
  if (role === "host" && user.role !== "host") {
    return <Navigate to="/app" replace />;
  }
  if (role === "resident" && user.role !== "resident") {
    return <Navigate to="/host" replace />;
  }
  return <>{children}</>;
}
