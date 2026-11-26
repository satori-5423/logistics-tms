import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  LinearProgress,
  Stack,
  TextField,
} from "@mui/material";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import CarrierScorecardsTable from "./CarrierScorecardsTable.tsx";
import {
  activeCarriers,
  buildCarrierScorecardRows,
  countFailedScorecards,
} from "./carrier-scorecards.ts";
import {
  defaultReportingPeriod,
  isForbidden,
  validateReportingRange,
  type ReportingRangeError,
} from "./report.ts";

interface PeriodDraft {
  from: string;
  to: string;
}

export default function ReportingCarrierScorecardsPanel() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const defaults = defaultReportingPeriod();
  const [draft, setDraft] = useState<PeriodDraft>(defaults);
  const [filters, setFilters] = useState<PeriodDraft>(defaults);
  const [rangeError, setRangeError] = useState<ReportingRangeError | null>(null);

  const carriers = useQuery({
    queryKey: ["carriers"],
    queryFn: () => api.mdm.listCarriers(),
  });

  const active = activeCarriers(carriers.data?.items ?? []);

  const scorecards = useQueries({
    queries: active.map((carrier) => ({
      queryKey: ["reporting", "carrierScorecard", carrier.id, { ...filters }],
      queryFn: () => api.tracking.scorecard(carrier.id, { ...filters }),
      enabled: carriers.isSuccess,
    })),
  });

  const scorecardsLoading = active.length > 0 && scorecards.every((query) => query.isPending);
  const loading = carriers.isPending || scorecardsLoading;
  const fetching = carriers.isFetching || scorecards.some((query) => query.isFetching);
  const failedCount = countFailedScorecards(scorecards);
  const allFailed = active.length > 0 && failedCount === active.length;
  const firstError = scorecards.find((query) => query.isError)?.error;
  const rows = buildCarrierScorecardRows(active, scorecards);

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
            <Button type="submit" variant="contained">
              {t("reporting.search")}
            </Button>
            <Button onClick={reset}>{t("reporting.reset")}</Button>
          </Stack>
        </Stack>
      </Card>

      {fetching && !loading ? <LinearProgress /> : null}
      {carriers.isError ? (
        isForbidden(carriers.error) ? (
          <Alert severity="warning">{t("reporting.carrierScorecardNoPermission")}</Alert>
        ) : (
          <ErrorBlock error={carriers.error} />
        )
      ) : loading ? (
        <LoadingBlock />
      ) : active.length === 0 ? (
        <EmptyState
          title={t("reporting.carrierScorecardsEmpty")}
          description={t("reporting.carrierScorecardsEmptyHint")}
        />
      ) : allFailed ? (
        isForbidden(firstError) ? (
          <Alert severity="warning">{t("reporting.carrierScorecardNoPermission")}</Alert>
        ) : (
          <ErrorBlock error={firstError} />
        )
      ) : (
        <>
          {failedCount > 0 ? (
            <Alert severity="warning">
              {t("reporting.carrierScorecardLoadFailed", { count: failedCount })}
            </Alert>
          ) : null}
          <CarrierScorecardsTable rows={rows} />
        </>
      )}
    </Stack>
  );
}
