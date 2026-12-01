import { useState } from "react";
import { Alert, Button, Card, LinearProgress, Stack, TextField } from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "./errors.ts";
import TemperatureAlertsTable from "./TemperatureAlertsTable.tsx";
import {
  temperatureAlertQuery,
  validateTemperatureRange,
  type TemperatureRangeError,
} from "./temperature.ts";

interface TemperaturePeriod {
  from: string;
  to: string;
}

export default function TemperatureAlertsPanel({
  onOpen,
}: {
  onOpen: (waybillNo: string) => void;
}) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [draft, setDraft] = useState<TemperaturePeriod>({ from: "", to: "" });
  const [filters, setFilters] = useState<TemperaturePeriod>({ from: "", to: "" });
  const [rangeError, setRangeError] = useState<TemperatureRangeError | null>(null);

  const alerts = useQuery({
    queryKey: ["tracking", "temperatureAlerts", filters],
    queryFn: () => api.tracking.temperatureAlerts(temperatureAlertQuery(filters.from, filters.to)),
    placeholderData: keepPreviousData,
  });

  const rows = alerts.data?.items ?? [];

  function apply(): void {
    const error = validateTemperatureRange(draft.from, draft.to);
    setRangeError(error);
    if (error) return;
    setFilters({ ...draft });
  }

  function reset(): void {
    setDraft({ from: "", to: "" });
    setFilters({ from: "", to: "" });
    setRangeError(null);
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
              type="date"
              size="small"
              label={t("transport.temperatureAlertsFrom")}
              value={draft.from}
              onChange={(event) => {
                setDraft((current) => ({ ...current, from: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "fromInvalid"}
              helperText={
                rangeError === "fromInvalid"
                  ? t("transport.temperatureAlertsFromInvalid")
                  : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              type="date"
              size="small"
              label={t("transport.temperatureAlertsTo")}
              value={draft.to}
              onChange={(event) => {
                setDraft((current) => ({ ...current, to: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "toInvalid" || rangeError === "rangeInvalid"}
              helperText={
                rangeError === "rangeInvalid"
                  ? t("transport.temperatureAlertsRangeInvalid")
                  : rangeError === "toInvalid"
                    ? t("transport.temperatureAlertsToInvalid")
                    : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <Button type="submit" variant="contained">
              {t("transport.temperatureAlertsSearch")}
            </Button>
            <Button onClick={reset}>{t("transport.temperatureAlertsReset")}</Button>
          </Stack>
        </Stack>
      </Card>

      {alerts.isFetching && !alerts.isLoading ? <LinearProgress /> : null}
      {alerts.isError ? (
        isForbidden(alerts.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={alerts.error} />
        )
      ) : alerts.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t("transport.temperatureAlertsEmpty")}
          description={t("transport.temperatureAlertsEmptyHint")}
        />
      ) : (
        <TemperatureAlertsTable alerts={rows} onOpen={onOpen} />
      )}
    </Stack>
  );
}
