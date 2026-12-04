import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { createRootRoute, createRoute, createRouter, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AppShell,
  Dashboard,
  EmptyState,
  ErrorBoundary,
  NotFoundView,
  Page,
  summarizeDashboard,
  type DashboardLabels,
  type NavItem,
} from "@logistics/ui-kit";
import { hasPermission, isPublicAuthPath, shouldRedirectToLogin, useAuth } from "./auth.tsx";
import { ErrorBlock, LoadingBlock } from "./components.tsx";
import LoginPage, { AcceptInvitePage, ForgotPasswordPage, ResetPasswordPage } from "./pages/LoginPage.tsx";
import OrdersPage from "./pages/OrdersPage.tsx";
import OrderDetailPage from "./pages/OrderDetailPage.tsx";
import StockPage from "./pages/StockPage.tsx";
import WaybillsPage from "./pages/WaybillsPage.tsx";
import ChargesPage from "./pages/ChargesPage.tsx";
import CustomersPage from "./pages/CustomersPage.tsx";
import AuditPage from "./pages/AuditPage.tsx";
import TenantSettingsPanel from "./features/mdm/TenantSettingsPanel.tsx";
import GettingStartedCard from "./features/mdm/GettingStartedCard.tsx";

type NavTarget =
  | "/dashboard"
  | "/orders"
  | "/stock"
  | "/waybills"
  | "/charges"
  | "/customers"
  | "/audit"
  | "/reporting"
  | "/settings";

const reportingPageLoader = import.meta.glob("./pages/ReportingPage.tsx")["./pages/ReportingPage.tsx"];
const ReportingPage = reportingPageLoader
  ? lazy(async () => {
      const module = (await reportingPageLoader()) as { default: ComponentType };
      return { default: module.default };
    })
  : null;

function ReportingPendingPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("reporting.nav", { defaultValue: t("nav.admin") })}>
      <EmptyState title={t("common.empty")} />
    </Page>
  );
}

function ReportingRoutePage() {
  if (!ReportingPage) return <ReportingPendingPage />;
  return (
    <Suspense fallback={<LoadingBlock height={400} />}>
      <ReportingPage />
    </Suspense>
  );
}

function Shell() {
  const { t } = useTranslation();
  const { principal, ready, logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isPublicAuth = isPublicAuthPath(pathname);

  useEffect(() => {
    if (shouldRedirectToLogin(ready, principal, pathname)) {
      void navigate({ to: "/login", replace: true });
    }
  }, [navigate, pathname, principal, ready]);

  useEffect(() => {
    if (ready && principal && isPublicAuth) void navigate({ to: "/dashboard" });
  }, [isPublicAuth, navigate, principal, ready]);

  if (!ready) return <LoadingBlock height={400} />;
  if (!principal) {
    if (!isPublicAuth) return <LoadingBlock height={400} />;
    if (pathname === "/accept-invite") return <AcceptInvitePage />;
    if (pathname === "/forgot-password") return <ForgotPasswordPage />;
    if (pathname === "/reset-password") return <ResetPasswordPage />;
    return <LoginPage />;
  }

  const navItems: Array<NavItem & { path: NavTarget }> = [
    { key: "dashboard", label: t("nav.dashboard"), path: "/dashboard" },
    { key: "orders", label: t("nav.orders"), path: "/orders" },
    { key: "stock", label: t("nav.stock"), path: "/stock" },
    { key: "waybills", label: t("nav.waybills"), path: "/waybills" },
    { key: "charges", label: t("nav.charges"), path: "/charges" },
    { key: "customers", label: t("nav.customers"), path: "/customers" },
    { key: "audit", label: t("audit.nav"), path: "/audit" },
    { key: "reporting", label: t("reporting.nav", { defaultValue: t("nav.admin") }), path: "/reporting" },
    { key: "settings", label: t("settings.tab"), path: "/settings" },
  ].filter((item) => {
    if (item.key === "dashboard") return true;
    if (item.key === "orders") return hasPermission(principal, "orders:read");
    if (item.key === "stock") return hasPermission(principal, "warehouse:read");
    if (item.key === "waybills") return hasPermission(principal, "transport:read");
    if (item.key === "charges") return hasPermission(principal, "billing:read");
    if (item.key === "audit") return hasPermission(principal, "platform:admin");
    if (item.key === "reporting") return hasPermission(principal, "reporting:read");
    if (item.key === "settings") return hasPermission(principal, "platform:admin");
    return hasPermission(principal, "mdm:read");
  }) as Array<NavItem & { path: NavTarget }>;

  return (
    <AppShell
      brand={t("app.name")}
      navItems={navItems}
      activePath={pathname}
      onNavigate={(path) => void navigate({ to: path as NavTarget })}
      userName={principal.username}
      roleLabel={principal.roles.map((role) => t(`role.${role}`, { defaultValue: role })).join(", ")}
      logoutLabel={t("actions.logout")}
      menuLabel={t("dashboard.openMenu")}
      skipToContentLabel={t("common.skipToContent")}
      onLogout={logout}
    >
      <Outlet />
    </AppShell>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundRoute,
});

function RootLayout() {
  return (
    <ErrorBoundary>
      <Shell />
    </ErrorBoundary>
  );
}

function NotFoundRoute() {
  const navigate = useNavigate();
  return <NotFoundView onHome={() => void navigate({ to: "/dashboard" })} />;
}

function DashboardRoute() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const canOrders = hasPermission(principal, "orders:read");
  const canWaybills = hasPermission(principal, "transport:read");
  const canStock = hasPermission(principal, "warehouse:read");
  const canCharges = hasPermission(principal, "billing:read");

  const orders = useQuery({
    queryKey: ["dashboard", "orders"],
    queryFn: () => api.orders.list({ pageSize: 100 }),
    enabled: canOrders,
  });
  const waybills = useQuery({
    queryKey: ["dashboard", "waybills"],
    queryFn: () => api.waybills.list(),
    enabled: canWaybills,
  });
  const stock = useQuery({
    queryKey: ["dashboard", "stock"],
    queryFn: () => api.stock.list(),
    enabled: canStock,
  });
  const charges = useQuery({
    queryKey: ["dashboard", "charges"],
    queryFn: () => api.charges.list(),
    enabled: canCharges,
  });

  const summary = summarizeDashboard({
    orders: orders.data,
    waybills: waybills.data?.items,
    stock: stock.data?.items,
    charges: charges.data?.items,
  });
  const loading =
    (canOrders && orders.isLoading) ||
    (canWaybills && waybills.isLoading) ||
    (canStock && stock.isLoading) ||
    (canCharges && charges.isLoading);
  const error = [orders.error, waybills.error, stock.error, charges.error].find(Boolean);

  const labels: DashboardLabels = {
    title: t("dashboard.title"),
    subtitle: t("dashboard.subtitle"),
    refresh: t("actions.refresh"),
    orders: t("dashboard.orders"),
    activeWaybills: t("dashboard.activeWaybills"),
    availableStock: t("dashboard.availableStock"),
    charges: t("dashboard.charges"),
    recentOrders: t("dashboard.recentOrders"),
    recentOrdersHint: t("dashboard.recentOrdersHint"),
    noOrders: t("dashboard.noOrders"),
    noOrdersDescription: t("dashboard.noOrdersDescription"),
    noAccess: t("common.noPermission"),
    viewAll: t("dashboard.viewAll"),
    reference: t("dashboard.reference"),
    customer: t("dashboard.customer"),
    status: t("dashboard.status"),
    createdAt: t("dashboard.createdAt"),
  };

  return (
    <Dashboard
      labels={labels}
      summary={summary}
      locale={i18n.language}
      loading={loading}
      canViewOrders={canOrders}
      error={error ? <ErrorBlock error={error} /> : undefined}
      onRefresh={() => void queryClient.invalidateQueries({ queryKey: ["dashboard"] })}
      onViewAll={() => void navigate({ to: "/orders" })}
      onOpenOrder={(order) => void navigate({ to: "/orders/$orderId", params: { orderId: order.id } })}
    >
      <GettingStartedCard />
    </Dashboard>
  );
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/dashboard" });
  },
});

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/dashboard",
  component: DashboardRoute,
});

const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: LoginPage });
const acceptInviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/accept-invite",
  component: AcceptInvitePage,
});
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
const stockRoute = createRoute({ getParentRoute: () => rootRoute, path: "/stock", component: StockPage });
const waybillsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/waybills", component: WaybillsPage });
const chargesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/charges", component: ChargesPage });
const customersRoute = createRoute({ getParentRoute: () => rootRoute, path: "/customers", component: CustomersPage });
const auditRoute = createRoute({ getParentRoute: () => rootRoute, path: "/audit", component: AuditPage });
const reportingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reporting",
  component: ReportingRoutePage,
});

function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <Page title={t("settings.tab")}>
      <TenantSettingsPanel />
    </Page>
  );
}

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsRoute,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  acceptInviteRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  dashboardRoute,
  ordersRoute,
  orderDetailRoute,
  stockRoute,
  waybillsRoute,
  chargesRoute,
  customersRoute,
  auditRoute,
  reportingRoute,
  settingsRoute,
]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });
