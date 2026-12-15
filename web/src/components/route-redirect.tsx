import { Navigate, useLocation } from "react-router-dom";
import { destination } from "../lib/workspace-routes";

export function RouteRedirect({ to }: { to: string }) {
  const location = useLocation();
  return (
    <Navigate to={destination(location, to)} state={location.state} replace />
  );
}

export function PreviewConsoleRedirect() {
  const location = useLocation();
  return (
    <RouteRedirect
      to={location.pathname.replace(/^\/preview\/console/, "/console")}
    />
  );
}
