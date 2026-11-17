import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import OperationsTable from "./OperationsTable.tsx";
import {
  defaultReportingPeriod,
  isForbidden,
  REPORTING_OPERATIONS_GROUP_BYS,
  validateReportingRange,
  type ReportingOperationsGroupByValue,
  type ReportingRangeError,
} from "./report.ts";

interface PeriodDraft {
  from: string;
  to: string;
}

export default function ReportingOperationsPanel() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const defaults = defaultReportingPeriod();
  const [draft, setDraft] = useState<PeriodDraft>(defaults);
  const [filters, setFilters] = useState<PeriodDraft>(defaults);
  const [groupBy, setGroupBy] = useState<ReportingOperationsGroupByValue>("warehouse");
  const [rangeError, setRangeError] = useState<ReportingRangeError | null>(null);

  const operations = useQuery({
    queryKey: ["reporting", "operations", { ...filters, groupBy }],
    queryFn: () => api.reporting.operations({ ...filters, groupBy }),
    placeholderData: keepPreviousData,
  });

  const rows = operations.data?.rows ?? [];

  function apply(): void {
    const error = validateReportingRange(draft.from, draft.to);
    setRangeError(error);
    if (error) return;
    setFilters({ ...draft });
  }

  function reset(): void {
    const period = defaultReportingPeriod();
    setDraft(period);
    setFilters(period);
    setGroupBy("warehouse");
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
              label={t("reporting.from")}
              value={draft.from}
              onChange={(event) => {
                setDraft((current) => ({ ...current, from: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "fromInvalid"}
              helperText={
                rangeError === "fromInvalid" ? t("reporting.errors.fromInvalid") : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              type="date"
              size="small"
              label={t("reporting.to")}
              value={draft.to}
              onChange={(event) => {
                setDraft((current) => ({ ...current, to: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "toInvalid" || rangeError === "rangeInvalid"}
              helperText={
                rangeError === "rangeInvalid"
                  ? t("reporting.errors.rangeInvalid")
                  : rangeError === "toInvalid"
                    ? t("reporting.errors.toInvalid")
                    : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              select
              size="small"
              label={t("reporting.groupBy")}
              value={groupBy}
              onChange={(event) => setGroupBy(event.target.value as ReportingOperationsGroupByValue)}
              sx={{ minWidth: 170 }}
            >
              {REPORTING_OPERATIONS_GROUP_BYS.map((option) => (
                <MenuItem key={option} value={option}>
                  {option === "warehouse"
                    ? t("reporting.groupWarehouse")
                    : option === "customer"
                      ? t("reporting.groupCustomer")
                      : t("reporting.groupDay")}
                </MenuItem>
              ))}
            </TextField>
            <Button type="submit" variant="contained">
              {t("reporting.search")}
            </Button>
            <Button onClick={reset}>{t("reporting.reset")}</Button>
          </Stack>
        </Stack>
      </Card>

      {operations.isFetching && !operations.isLoading ? <LinearProgress /> : null}
      {operations.isError ? (
        isForbidden(operations.error) ? (
          <Alert severity="warning">{t("reporting.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={operations.error} />
        )
      ) : operations.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState title={t("reporting.empty")} description={t("reporting.emptyHint")} />
      ) : (
        <OperationsTable rows={rows} groupBy={groupBy} />
      )}
    </Stack>
  );
}
