import { createRootRoute, createRoute, createRouter, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AppShell, type NavItem } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "./auth.tsx";
import { LoadingBlock } from "./components.tsx";
import LoginPage from "./pages/LoginPage.tsx";
import OrdersPage from "./pages/OrdersPage.tsx";
import OrderDetailPage from "./pages/OrderDetailPage.tsx";
import StockPage from "./pages/StockPage.tsx";
import WaybillsPage from "./pages/WaybillsPage.tsx";
import ChargesPage from "./pages/ChargesPage.tsx";
import CustomersPage from "./pages/CustomersPage.tsx";

type NavTarget = "/orders" | "/stock" | "/waybills" | "/charges" | "/customers";

function Shell() {
  const { t } = useTranslation();
  const { principal, ready, logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  if (!ready) return <LoadingBlock height={400} />;
  if (!principal) return <LoginPage />;

  const navItems: Array<NavItem & { path: NavTarget }> = [
    { key: "orders", label: t("nav.orders"), path: "/orders" },
    { key: "stock", label: t("nav.stock"), path: "/stock" },
    { key: "waybills", label: t("nav.waybills"), path: "/waybills" },
    { key: "charges", label: t("nav.charges"), path: "/charges" },
    { key: "customers", label: t("nav.customers"), path: "/customers" },
  ].filter((item) => {
    if (item.key === "orders") return hasPermission(principal, "orders:read");
    if (item.key === "stock") return hasPermission(principal, "warehouse:read");
    if (item.key === "waybills") return hasPermission(principal, "transport:read");
    if (item.key === "charges") return hasPermission(principal, "billing:read");
    return hasPermission(principal, "mdm:read");
  }) as Array<NavItem & { path: NavTarget }>;

  return (
    <AppShell
      brand={t("app.name")}
      navItems={navItems}
      activePath={pathname}
      onNavigate={(path) => void navigate({ to: path as NavTarget })}
      userName={principal.username}
      roleLabel={principal.roles.join(", ")}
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

const routeTree = rootRoute.addChildren([
  indexRoute,
  ordersRoute,
  orderDetailRoute,
  stockRoute,
  waybillsRoute,
  chargesRoute,
  customersRoute,
]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });
