import {
  adminTabForPath,
  adminPaths,
  adminDestination,
  legacyAdminTab,
} from "./lib/admin-routes";
import {
  RouteRedirect,
  PreviewConsoleRedirect,
} from "./components/route-redirect";
import React, { useEffect, useRef, lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import {
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
  Outlet,
  Navigate,
  Route,
  useLocation,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DirectionProvider } from "@radix-ui/react-direction";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { MotionConfig } from "framer-motion";
import { Toaster } from "sonner";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "./tokens/theme.css";
import "./components/system.css";
import "./components/product.css";
import "./components/refinement.css";
import "./components/select-controls.css";
import i18n from "./i18n";
import { usePreferences } from "./lib/preferences";
import {
  useSystemAccess,
  sessionQueryIdentity,
  isAdmin,
  canReadFinance,
} from "./lib/system-access";
import { useProductPreview } from "./lib/product-preview";
import { onAuthLoss, ApiError } from "./lib/api/http";
import {
  SessionRestoreProvider,
  useSessionRestore,
} from "./lib/session-restore";
import { Button } from "./components/ui/button";
import StaffSecuritySetup from "./features/staff-security-setup";
import { ManualCopyDialog } from "./components/manual-copy-dialog";
import { loginReturnURL } from "./lib/auth-return";
import { PublicFooter } from "./components/public-footer";
import { RouteLoadError } from "./components/route-load-error";

const ResourceWorkspace = lazy(() => import("./components/resource-workspace"));
const DesignSystem = lazy(() => import("./pages/design-system"));
const BrandHome = lazy(() => import("./pages/brand-home"));
const ModelSquare = lazy(() => import("./pages/models/index"));
const ModelDetail = lazy(() => import("./pages/models/detail"));
const StatusPage = lazy(() => import("./pages/status"));
const DocsPage = lazy(() => import("./pages/docs/index"));
const LegalPage = lazy(() => import("./pages/legal/index"));
const ConsolePreview = lazy(() => import("./pages/console-preview"));
const AdminPortal = lazy(() => import("./pages/admin"));
const FinancePortal = lazy(() => import("./pages/finance"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60000,
      // Retry on transient server errors (5xx) or network
      // failures (fetch throws TypeError, not ApiError). Never
      // retry 4xx client errors. (B14)
      retry: (failureCount, error) =>
        (!(error instanceof ApiError) || error.status >= 500) &&
        failureCount < 1,
      refetchOnWindowFocus: false,
    },
  },
});

function RouteContext() {
  const { pathname, hash } = useLocation();
  const language = usePreferences((s) => s.language);
  const previousPath = useRef(pathname);

  useEffect(() => {
    let key = "pHome";
    if (pathname.includes("design-system")) key = "designSystem";
    else if (
      pathname.includes("service-quality") ||
      /^\/console\/quality(?:\/|$)/.test(pathname)
    )
      key = "navServiceQuality";
    else if (pathname.includes("smart-routing")) key = "navSmartRouting";
    else if (pathname.endsWith("/billing/recharge")) key = "recharge";
    else if (pathname.endsWith("/billing")) key = "billingTitle";
    else if (pathname.includes("console")) key = "pConsole";
    else if (pathname.includes("models")) key = "navModels";
    else if (pathname.includes("status")) key = "navStatus";
    else if (pathname.includes("docs")) key = "navDocs";
    else if (pathname.includes("admin")) key = "navAdmin";
    else if (pathname === "/finance") key = "roleFinance";
    else if (pathname.includes("login")) key = "navLogin";
    else if (pathname.includes("register")) key = "navRegister";
    else if (pathname.includes("forgot-password")) key = "resetPassword";

    document.title = `${i18n.t("brand", { lng: language })} · ${i18n.t(key, { lng: language })}`;
  }, [pathname, language]);

  useEffect(() => {
    const authPaths = ["/login", "/register", "/forgot-password"];
    const homePaths = ["/", "/preview/home", ...authPaths];
    const keepHomePosition =
      homePaths.includes(pathname) &&
      homePaths.includes(previousPath.current) &&
      (authPaths.includes(pathname) ||
        authPaths.includes(previousPath.current));
    previousPath.current = pathname;
    if (keepHomePosition) return;
    if (hash)
      document
        .getElementById(hash.slice(1))
        ?.scrollIntoView({ behavior: "instant" });
    else window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash]);

  return null;
}

/**
 * The operations back office is a system-administrator surface, matching how
 * /console gates its SYSTEM SETTINGS section (src/lib/system-access.ts).
 */
function AdminOnly({ children }: { children: React.ReactNode }) {
  const role = useSystemAccess((s) => s.role);
  if (!isAdmin(role)) return <Navigate to="/console" replace />;
  return <>{children}</>;
}

function FinanceOnly({ children }: { children: React.ReactNode }) {
  const role = useSystemAccess((s) => s.role);
  if (!canReadFinance(role)) return <Navigate to="/console" replace />;
  return <>{children}</>;
}

/**
 * RequireAuth gates console routes on login state. During the
 * initial session-restore it shows a loader; once ready,
 * unauthenticated users are redirected to the login dialog.
 */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { status, retry } = useSessionRestore();
  const language = usePreferences((s) => s.language);
  const isLoggedIn = useSystemAccess((s) => s.session.accountId !== null);
  const securitySetupRequired = useSystemAccess((s) => s.securitySetupRequired);
  if (status === "unavailable") {
    const message =
      language === "zh"
        ? "暂时无法确认登录状态，请重试。"
        : language === "ar"
          ? "تعذر التحقق من حالة تسجيل الدخول مؤقتًا. حاول مجددًا."
          : "Unable to check your session. Please retry.";
    return (
      <div className="route-loading" role="alert">
        {message}
        <Button variant="ghost" onClick={retry}>
          {i18n.t("retry")}
        </Button>
      </div>
    );
  }
  if (status === "checking") {
    return (
      <div className="route-loading" role="status">
        {i18n.t("loading")}
      </div>
    );
  }
  if (!isLoggedIn)
    return (
      <Navigate
        to={loginReturnURL(location.pathname + location.search + location.hash)}
        replace
      />
    );
  if (securitySetupRequired) return <StaffSecuritySetup />;
  return <>{children}</>;
}

function SystemWorkspace() {
  const location = useLocation();
  if (location.pathname.replace(/\/$/, "") === "/console/system/requests")
    return (
      <AdminOnly>
        <ConsolePreview />
      </AdminOnly>
    );
  const tab = adminTabForPath(location.pathname);
  return tab ? (
    <AdminOnly>
      <AdminPortal routeTab={tab} />
    </AdminOnly>
  ) : (
    <ConsolePreview />
  );
}

function AdminEntry() {
  const location = useLocation();
  const tab = legacyAdminTab(location.search, location.hash);
  return adminPaths[tab] ? (
    <Navigate
      replace
      state={location.state}
      to={adminDestination(tab, location)}
    />
  ) : (
    <AdminPortal />
  );
}

function RoutedApp() {
  const { pathname, state } = useLocation();
  const signedIn = useSystemAccess((s) => s.session.accountId !== null);
  const { status } = useSessionRestore();
  const inWorkspace =
    (signedIn || status !== "ready") &&
    state?.inConsole === true &&
    /^\/(models|docs|status)(?:\/|$)/.test(pathname);
  return (
    <>
      <RouteContext />
      <Suspense
        fallback={
          <div className="route-loading" role="status">
            {i18n.t("loading")}
          </div>
        }
      >
        {inWorkspace ? (
          <RequireAuth>
            <ResourceWorkspace />
          </RequireAuth>
        ) : (
          <Outlet />
        )}
      </Suspense>
      {!inWorkspace && <PublicFooter />}
      <ManualCopyDialog />
    </>
  );
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<RoutedApp />} errorElement={<RouteLoadError />}>
      {/* Public Marketing & Specs */}
      <Route path="/" element={<BrandHome />} />
      <Route path="/preview/home" element={<BrandHome />} />
      <Route path="/models" element={<ModelSquare />} />
      <Route path="/models/:id" element={<ModelDetail />} />
      <Route path="/status" element={<StatusPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/docs/:slug" element={<DocsPage />} />
      <Route path="/legal/:doc" element={<LegalPage />} />

      {/* Authentication */}
      <Route path="/login" element={<BrandHome />} />
      <Route path="/register" element={<BrandHome />} />
      <Route path="/forgot-password" element={<BrandHome />} />

      {/* Console */}
      <Route
        path="/service-quality"
        element={<RouteRedirect to="/console/service-quality" />}
      />
      <Route
        path="/smart-routing"
        element={<RouteRedirect to="/console/smart-routing" />}
      />
      <Route
        path="/console/system/*"
        element={
          <RequireAuth>
            <SystemWorkspace />
          </RequireAuth>
        }
      />
      <Route
        path="/console/*"
        element={
          <RequireAuth>
            <ConsolePreview />
          </RequireAuth>
        }
      />
      <Route path="/preview/console/*" element={<PreviewConsoleRedirect />} />

      {/* Operations back office (M9): reachable only as the system admin. */}
      <Route
        path="/finance"
        element={
          <RequireAuth>
            <FinanceOnly>
              <FinancePortal />
            </FinanceOnly>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/*"
        element={
          <RequireAuth>
            <AdminOnly>
              <AdminEntry />
            </AdminOnly>
          </RequireAuth>
        }
      />

      {/* Design System */}
      <Route path="/design-system" element={<DesignSystem />} />

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>,
  ),
  { future: { v7_relativeSplatPath: true } },
);

function App() {
  const { language, theme } = usePreferences();

  // Allow clearing the demo-auth lockout via ?unlock — visit
  // /login?unlock to reset the client-side auth state. (demoAuth)
  useEffect(() => {
    if (window.location.search.includes("unlock")) {
      try {
        sessionStorage.removeItem("veyra.demo-auth.v2");
      } catch {
        /* Storage may be blocked; continue. */
      }
      window.location.replace("/login");
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = theme;
    void i18n.changeLanguage(language);
  }, [language, theme]);

  // Bind global auth loss to the request's confirmed session scope.
  useEffect(() => {
    return onAuthLoss(
      () => {
        useProductPreview.getState().logout();
        useSystemAccess.getState().setSession(null);
        queryClient.clear();
        // Hard redirect: the session is gone, so the full app state
        // must be discarded. This also avoids stale React Query caches.
        if (window.location.pathname !== "/login") {
          window.location.href = loginReturnURL(
            window.location.pathname +
              window.location.search +
              window.location.hash,
          );
        }
      },
      () => JSON.stringify(sessionQueryIdentity(useSystemAccess.getState())),
      () => useSystemAccess.getState().session.accountId,
    );
  }, []);

  return (
    <DirectionProvider dir={language === "ar" ? "rtl" : "ltr"}>
      <TooltipProvider delayDuration={250}>
        <MotionConfig reducedMotion="user">
          <RouterProvider
            router={router}
            future={{ v7_startTransition: true }}
          />

          <Toaster
            theme={theme}
            position={language === "ar" ? "bottom-left" : "bottom-right"}
            dir={language === "ar" ? "rtl" : "ltr"}
            closeButton
            toastOptions={{ className: "xy-toast" }}
          />
        </MotionConfig>
      </TooltipProvider>
    </DirectionProvider>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionRestoreProvider>
        <App />
      </SessionRestoreProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
