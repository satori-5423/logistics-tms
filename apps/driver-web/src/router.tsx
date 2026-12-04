import { useEffect } from "react";
import { createRootRoute, createRoute, createRouter, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AppShell, type NavItem } from "@logistics/ui-kit";
import { isPublicAuthPath, shouldRedirectToLogin, useAuth } from "./auth.tsx";
import { LoadingBlock } from "./components.tsx";
import OfflineBanner from "./features/offline/OfflineBanner.tsx";
import LoginPage from "./pages/LoginPage.tsx";
import TasksPage from "./pages/TasksPage.tsx";
import TaskDetailPage from "./pages/TaskDetailPage.tsx";

type NavTarget = "/tasks";

function Shell() {
  const { t } = useTranslation();
  const { principal, ready, logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  useEffect(() => {
    if (shouldRedirectToLogin(ready, principal, pathname)) {
      void navigate({ to: "/login", replace: true });
      return;
    }
    if (ready && principal && isPublicAuthPath(pathname)) {
      void navigate({ to: "/tasks", replace: true });
    }
  }, [navigate, pathname, principal, ready]);

  if (!ready) return <LoadingBlock height={400} />;
  if (!principal) {
    return isPublicAuthPath(pathname) ? <LoginPage /> : <LoadingBlock height={400} />;
  }

  const navItems: Array<NavItem & { path: NavTarget }> = [
    { key: "tasks", label: t("nav.tasks"), path: "/tasks" },
  ];

  return (
    <AppShell
      brand={t("app.driver")}
      navItems={navItems}
      activePath={pathname}
      onNavigate={(path) => void navigate({ to: path as NavTarget })}
      userName={principal.username}
      logoutLabel={t("actions.logout")}
      menuLabel={t("nav.tasks")}
      onLogout={logout}
    >
      <OfflineBanner />
      <Outlet />
    </AppShell>
  );
}

const rootRoute = createRootRoute({ component: Shell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/tasks" });
  },
});
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: LoginPage });
const tasksRoute = createRoute({ getParentRoute: () => rootRoute, path: "/tasks", component: TasksPage });
const taskDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tasks/$waybillNo",
  component: TaskDetailPage,
});

const routeTree = rootRoute.addChildren([indexRoute, loginRoute, tasksRoute, taskDetailRoute]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });
