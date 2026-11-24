import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import {
  downloadBlob,
  downloadCsv,
  reportingCsvFilename,
  reportingPdfFilename,
} from "./download.ts";
import OperationsTable from "./OperationsTable.tsx";
import {
  defaultReportingPeriod,
  isForbidden,
  REPORTING_OPERATIONS_GROUP_BYS,
  validateReportingRange,
  type ReportingOperationsGroupByValue,
  type ReportingRangeError,
} from "./report.ts";
import type { ReportViewSelection } from "./saved-views.ts";

interface PeriodDraft {
  from: string;
  to: string;
}

export interface ReportingOperationsPanelProps {
  initial?: ReportViewSelection;
  onViewChange?: (selection: ReportViewSelection) => void;
}

export default function ReportingOperationsPanel({
  initial,
  onViewChange,
}: ReportingOperationsPanelProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const initialPeriod = initial
    ? { from: initial.from, to: initial.to }
    : defaultReportingPeriod();
  const [draft, setDraft] = useState<PeriodDraft>(initialPeriod);
  const [filters, setFilters] = useState<PeriodDraft>(initialPeriod);
  const [groupBy, setGroupBy] = useState<ReportingOperationsGroupByValue>(
    initial && (REPORTING_OPERATIONS_GROUP_BYS as readonly string[]).includes(initial.groupBy)
      ? (initial.groupBy as ReportingOperationsGroupByValue)
      : "warehouse",
  );
  const [rangeError, setRangeError] = useState<ReportingRangeError | null>(null);

  const operations = useQuery({
    queryKey: ["reporting", "operations", { ...filters, groupBy }],
    queryFn: () => api.reporting.operations({ ...filters, groupBy }),
    placeholderData: keepPreviousData,
  });

  const rows = operations.data?.rows ?? [];

  useEffect(() => {
    onViewChange?.({ from: filters.from, to: filters.to, groupBy });
  }, [filters.from, filters.to, groupBy, onViewChange]);

  const exportCsv = useMutation({
    mutationFn: () => api.reporting.exportOperationsCsv({ ...filters, groupBy }),
    onSuccess: (csv) =>
      downloadCsv(reportingCsvFilename("operations", filters.from, filters.to), csv),
  });

  const exportPdf = useMutation({
    mutationFn: () => api.reporting.exportOperationsPdf({ ...filters, groupBy }),
    onSuccess: (blob) =>
      downloadBlob(reportingPdfFilename("operations", filters.from, filters.to), blob),
  });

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
            <Button
              type="button"
              variant="outlined"
              startIcon={<DownloadIcon />}
              disabled={exportCsv.isPending}
              onClick={() => exportCsv.mutate()}
            >
              {t("reporting.exportCsv")}
            </Button>
            <Button
              type="button"
              variant="outlined"
              startIcon={<DownloadIcon />}
              disabled={exportPdf.isPending}
              onClick={() => exportPdf.mutate()}
            >
              {t("reporting.exportPdf")}
            </Button>
          </Stack>
        </Stack>
      </Card>

      {exportCsv.isError ? (
        <Alert severity="error">{t("reporting.exportFailed")}</Alert>
      ) : null}
      {exportPdf.isError ? (
        <Alert severity="error">{t("reporting.pdfExportFailed")}</Alert>
      ) : null}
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
