import { useState } from "react";
import { Alert, Button, Card, Stack, TextField, Typography } from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import AlertsTable from "./AlertsTable.tsx";
import { isForbidden } from "./errors.ts";
import TemperatureAlertsPanel from "./TemperatureAlertsPanel.tsx";

interface AlertFilters {
  staleHours?: number;
  dwellHours?: number;
}

function toHours(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export default function WaybillAlertsPanel({ onOpen }: { onOpen: (waybillNo: string) => void }) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [staleInput, setStaleInput] = useState("");
  const [dwellInput, setDwellInput] = useState("");
  const [filters, setFilters] = useState<AlertFilters>({});

  const alerts = useQuery({
    queryKey: ["tracking", "alerts", filters],
    queryFn: () => api.tracking.alerts(filters),
    placeholderData: keepPreviousData,
  });

  const rows = alerts.data?.items ?? [];

  function apply(): void {
    setFilters({ staleHours: toHours(staleInput), dwellHours: toHours(dwellInput) });
  }

  function reset(): void {
    setStaleInput("");
    setDwellInput("");
    setFilters({});
  }

  return (
    <Stack spacing={2}>
      <Card sx={{ p: 2 }}>
        <Stack
          component="form"
          spacing={1.5}
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <TextField
              type="number"
              size="small"
              label={t("transport.alertsStaleHours")}
              value={staleInput}
              onChange={(event) => setStaleInput(event.target.value)}
              slotProps={{ htmlInput: { min: 1, step: 1 } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              type="number"
              size="small"
              label={t("transport.alertsDwellHours")}
              value={dwellInput}
              onChange={(event) => setDwellInput(event.target.value)}
              slotProps={{ htmlInput: { min: 1, step: 1 } }}
              sx={{ minWidth: 180 }}
            />
            <Button type="submit" variant="contained">
              {t("transport.alertsSearch")}
            </Button>
            <Button onClick={reset}>{t("transport.alertsReset")}</Button>
          </Stack>
        </Stack>
      </Card>

      {alerts.isError ? (
        isForbidden(alerts.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={alerts.error} />
        )
      ) : alerts.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState title={t("transport.alertsEmpty")} description={t("transport.alertsEmptyHint")} />
      ) : (
        <AlertsTable alerts={rows} onOpen={onOpen} />
      )}

      <Typography variant="subtitle2" sx={{ pt: 1 }}>
        {t("transport.temperatureAlerts")}
      </Typography>
      <TemperatureAlertsPanel onOpen={onOpen} />
    </Stack>
  );
}
