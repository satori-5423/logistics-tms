import { useEffect, type ReactNode } from "react";
import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { AppBar, Box, Button, Stack, Toolbar } from "@mui/material";
import { useTranslation } from "react-i18next";
import { AppShell, LanguageSwitcher, type NavItem } from "@logistics/ui-kit";
import { isPublicAuthPath, shouldRedirectToLogin, useAuth } from "./auth.tsx";
import { LoadingBlock } from "./components.tsx";
import BrandMark from "./features/branding/BrandMark.tsx";
import { useBranding } from "./features/branding/BrandingProvider.tsx";
import { shouldUsePublicLayout } from "./features/navigation/layout.ts";
import LoginPage from "./pages/LoginPage.tsx";
import RegisterPage from "./pages/RegisterPage.tsx";
import ForgotPasswordPage from "./pages/ForgotPasswordPage.tsx";
import ResetPasswordPage from "./pages/ResetPasswordPage.tsx";
import OrdersPage from "./pages/OrdersPage.tsx";
import OrderDetailPage from "./pages/OrderDetailPage.tsx";
import InventoryPage from "./pages/InventoryPage.tsx";
import BillingPage from "./pages/BillingPage.tsx";
import AppointmentsPage from "./pages/AppointmentsPage.tsx";
import NotificationsPage from "./pages/NotificationsPage.tsx";
import ReportsPage from "./pages/ReportsPage.tsx";
import AccountPage from "./pages/AccountPage.tsx";
import PublicTrackPage from "./pages/PublicTrackPage.tsx";

type NavTarget =
  | "/orders"
  | "/inventory"
  | "/appointments"
  | "/notifications"
  | "/reports"
  | "/billing"
  | "/track"
  | "/account";

function PublicLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { principal } = useAuth();
  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
      <AppBar position="static" sx={{ bgcolor: "background.paper", color: "text.primary" }} elevation={0}>
        <Toolbar sx={{ gap: 1 }}>
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <BrandMark variant="subtitle1" noWrap />
          </Box>
          <Stack direction="row" spacing={{ xs: 1, sm: 2 }} alignItems="center" sx={{ flexShrink: 0 }}>
            <LanguageSwitcher />
            <Button component={Link} to={principal ? "/orders" : "/login"} size="small">
              {principal ? t("nav.orders") : t("actions.login")}
            </Button>
          </Stack>
        </Toolbar>
      </AppBar>
      <Box sx={{ p: { xs: 2, sm: 4 }, maxWidth: 1100, mx: "auto" }}>{children}</Box>
    </Box>
  );
}

function Shell() {
  const { t } = useTranslation();
  const { principal, ready, logout } = useAuth();
  const { branding } = useBranding();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isTrackPage = pathname.startsWith("/track");
  const isAuthPage = isPublicAuthPath(pathname);
  const showPublicLayout = shouldUsePublicLayout(pathname, Boolean(principal));

  useEffect(() => {
    if (!ready) return;
    if (principal && isAuthPage) {
      void navigate({ to: "/orders" });
      return;
    }
    if (!isTrackPage && shouldRedirectToLogin(ready, principal, pathname)) {
      void navigate({ to: "/login", replace: true });
    }
  }, [isAuthPage, isTrackPage, navigate, pathname, principal, ready]);

  if (!ready) return <LoadingBlock height={400} />;
  if (showPublicLayout) {
    return (
      <PublicLayout>
        <Outlet />
      </PublicLayout>
    );
  }
  if (!principal) {
    if (pathname === "/register") return <RegisterPage />;
    if (pathname === "/forgot-password") return <ForgotPasswordPage />;
    if (pathname === "/reset-password") return <ResetPasswordPage />;
    return <LoginPage />;
  }

  const navItems: Array<NavItem & { path: NavTarget }> = [
    { key: "orders", label: t("nav.orders"), path: "/orders" },
    { key: "inventory", label: t("nav.inventory"), path: "/inventory" },
    { key: "appointments", label: t("nav.appointments"), path: "/appointments" },
    { key: "notifications", label: t("nav.notifications"), path: "/notifications" },
    { key: "reports", label: t("nav.reports"), path: "/reports" },
    { key: "billing", label: t("nav.billing"), path: "/billing" },
    { key: "track", label: t("nav.tracking"), path: "/track" },
    { key: "account", label: t("nav.account"), path: "/account" },
  ];

  return (
    <AppShell
      brand={branding.brandName}
      navItems={navItems}
      activePath={pathname}
      onNavigate={(path) => void navigate({ to: path as NavTarget })}
      userName={principal.username}
      logoutLabel={t("actions.logout")}
      onLogout={logout}
    >
      <Outlet />
    </AppShell>
  );
}

const rootRoute = createRootRoute({ component: Shell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/orders" });
  },
});
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: LoginPage });
const registerRoute = createRoute({ getParentRoute: () => rootRoute, path: "/register", component: RegisterPage });
const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  component: ForgotPasswordPage,
});
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  component: ResetPasswordPage,
});
const ordersRoute = createRoute({ getParentRoute: () => rootRoute, path: "/orders", component: OrdersPage });
const orderDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders/$orderId",
  component: OrderDetailPage,
});
const inventoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inventory",
  component: InventoryPage,
});
const billingRoute = createRoute({ getParentRoute: () => rootRoute, path: "/billing", component: BillingPage });
const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/notifications",
  component: NotificationsPage,
});
const appointmentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/appointments",
  component: AppointmentsPage,
});
const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  component: ReportsPage,
});
const accountRoute = createRoute({ getParentRoute: () => rootRoute, path: "/account", component: AccountPage });
const trackRoute = createRoute({ getParentRoute: () => rootRoute, path: "/track", component: PublicTrackPage });
const trackDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/track/$waybillNo",
  component: PublicTrackPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  registerRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  ordersRoute,
  orderDetailRoute,
  inventoryRoute,
  billingRoute,
  notificationsRoute,
  appointmentsRoute,
  reportsRoute,
  accountRoute,
  trackRoute,
  trackDetailRoute,
]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });
