import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { hasPermission, useAuth } from "../../auth.tsx";
import { LoadingBlock } from "../../components.tsx";
import {
  dismissGettingStarted,
  gettingStartedProgress,
  gettingStartedState,
  isGettingStartedDismissed,
} from "./gettingStarted.ts";

interface Step {
  key: "settings" | "masterData" | "firstOrder";
  titleKey: string;
  hintKey: string;
  path: "/settings" | "/customers" | "/orders";
}

const STEPS: readonly Step[] = [
  {
    key: "settings",
    titleKey: "gettingStarted.settings",
    hintKey: "gettingStarted.settingsHint",
    path: "/settings",
  },
  {
    key: "masterData",
    titleKey: "gettingStarted.masterData",
    hintKey: "gettingStarted.masterDataHint",
    path: "/customers",
  },
  {
    key: "firstOrder",
    titleKey: "gettingStarted.firstOrder",
    hintKey: "gettingStarted.firstOrderHint",
    path: "/orders",
  },
];

/**
 * Tenant onboarding guide for platform admins. Each step is derived from an
 * existing read endpoint, so the card never blocks the dashboard on failure.
 */
export default function GettingStartedCard() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState(() => isGettingStartedDismissed());
  const isAdmin = hasPermission(principal, "platform:admin");

  const tenant = useQuery({
    queryKey: ["getting-started", "tenant"],
    queryFn: () => api.platform.tenant(),
    enabled: isAdmin,
  });
  const warehouses = useQuery({
    queryKey: ["getting-started", "warehouses"],
    queryFn: () => api.mdm.listWarehouses(),
    enabled: isAdmin,
  });
  const customers = useQuery({
    queryKey: ["getting-started", "customers"],
    queryFn: () => api.mdm.listCustomers({ pageSize: 1 }),
    enabled: isAdmin,
  });
  const items = useQuery({
    queryKey: ["getting-started", "items"],
    queryFn: () => api.mdm.listItems({ pageSize: 1 }),
    enabled: isAdmin,
  });
  const orders = useQuery({
    queryKey: ["getting-started", "orders"],
    queryFn: () => api.orders.list({ pageSize: 1 }),
    enabled: isAdmin,
  });

  if (!isAdmin || dismissed) return null;

  const queries = [tenant, warehouses, customers, items, orders];
  const loading = queries.some((query) => query.isLoading);
  const error = queries.find((query) => query.isError)?.error;

  const progress = gettingStartedProgress({
    settings: Boolean(tenant.data),
    warehouses: warehouses.data?.items.length ?? 0,
    customers: customers.data?.total ?? 0,
    items: items.data?.total ?? 0,
    orders: orders.data?.total ?? 0,
  });
  const guide = gettingStartedState(progress);

  function dismiss() {
    dismissGettingStarted();
    setDismissed(true);
  }

  return (
    <Card>
      <CardContent>
        <Stack spacing={2}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            justifyContent="space-between"
            alignItems={{ xs: "flex-start", sm: "center" }}
          >
            <Stack>
              <Typography variant="h6">{t("gettingStarted.title")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t("gettingStarted.subtitle")}
              </Typography>
            </Stack>
            <Button size="small" onClick={dismiss}>
              {t("gettingStarted.dismiss")}
            </Button>
          </Stack>

          {progress.allDone ? <Alert severity="success">{t("gettingStarted.allDone")}</Alert> : null}
          {error ? (
            <Alert
              severity="warning"
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    for (const query of queries) void query.refetch();
                  }}
                >
                  {t("gettingStarted.retry")}
                </Button>
              }
            >
              {t("gettingStarted.error")}
            </Alert>
          ) : null}

          {loading ? (
            <LoadingBlock height={80} />
          ) : (
            <>
              <Stack spacing={0.5}>
                <Stack direction="row" justifyContent="space-between" spacing={1}>
                  <Typography variant="caption" color="text.secondary">
                    {t("gettingStarted.progressLabel")}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t("gettingStarted.percentDone", { percent: guide.percent })}
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={guide.percent}
                  aria-label={t("gettingStarted.progressLabel")}
                  sx={{ borderRadius: 1 }}
                />
                {!progress.allDone ? (
                  <Typography variant="caption" color="text.secondary">
                    {t("gettingStarted.stepCounter", {
                      current: guide.currentIndex,
                      total: guide.total,
                    })}
                  </Typography>
                ) : null}
              </Stack>

              <Stack divider={<Divider />} spacing={1}>
                {STEPS.map((step) => {
                  const done = progress[step.key];
                  const isCurrent = guide.currentStep === step.key;
                  return (
                    <Box
                      key={step.key}
                      aria-current={isCurrent ? "step" : undefined}
                      data-current={isCurrent ? "true" : undefined}
                      sx={{
                        p: 1,
                        borderRadius: 1,
                        bgcolor: isCurrent ? "action.hover" : "transparent",
                        outline: isCurrent ? "1px solid" : "none",
                        outlineColor: "primary.main",
                      }}
                    >
                      <Stack
                        direction={{ xs: "column", sm: "row" }}
                        spacing={1}
                        justifyContent="space-between"
                        alignItems={{ xs: "flex-start", sm: "center" }}
                      >
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Chip
                            size="small"
                            color={done ? "success" : isCurrent ? "primary" : "default"}
                            label={
                              done
                                ? t("gettingStarted.complete")
                                : isCurrent
                                  ? t("gettingStarted.current")
                                  : t("gettingStarted.pending")
                            }
                          />
                          <Stack>
                            <Typography variant="body2" sx={{ fontWeight: isCurrent ? 600 : 400 }}>
                              {t(step.titleKey)}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {t(step.hintKey)}
                            </Typography>
                          </Stack>
                        </Stack>
                        {isCurrent ? (
                          <Button
                            variant="contained"
                            size="small"
                            aria-label={t("gettingStarted.nextAria", { step: t(step.titleKey) })}
                            onClick={() => void navigate({ to: step.path })}
                            sx={{ alignSelf: { xs: "stretch", sm: "center" } }}
                          >
                            {t("gettingStarted.next")}
                          </Button>
                        ) : (
                          <Button
                            size="small"
                            onClick={() => void navigate({ to: step.path })}
                            sx={{ alignSelf: { xs: "stretch", sm: "center" } }}
                          >
                            {t("gettingStarted.open")}
                          </Button>
                        )}
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
