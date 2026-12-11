import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  LinearProgress,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ReportingSummaryRow } from "@logistics/contracts";
import { downloadBlob, EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import ReportingCharts from "./ReportingCharts.tsx";
import {
  downloadCsv,
  reportingCsvFilename,
  reportingPdfFilename,
} from "./download.ts";
import {
  defaultReportingPeriod,
  formatRevenue,
  isForbidden,
  isUnroutedRouteLabel,
  REPORTING_GROUP_BYS,
  validateReportingRange,
  type ReportingGroupByValue,
  type ReportingRangeError,
} from "./report.ts";
import type { ReportViewSelection } from "./saved-views.ts";

interface PeriodDraft {
  from: string;
  to: string;
}

export interface ReportingPanelProps {
  initial?: ReportViewSelection;
  onViewChange?: (selection: ReportViewSelection) => void;
}

export default function ReportingPanel({ initial, onViewChange }: ReportingPanelProps) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const initialPeriod = initial
    ? { from: initial.from, to: initial.to }
    : defaultReportingPeriod();
  const [draft, setDraft] = useState<PeriodDraft>(initialPeriod);
  const [filters, setFilters] = useState<PeriodDraft>(initialPeriod);
  const [groupBy, setGroupBy] = useState<ReportingGroupByValue>(
    initial && (REPORTING_GROUP_BYS as readonly string[]).includes(initial.groupBy)
      ? (initial.groupBy as ReportingGroupByValue)
      : "customer",
  );
  const [rangeError, setRangeError] = useState<ReportingRangeError | null>(null);

  const summary = useQuery({
    queryKey: ["reporting", "summary", { ...filters, groupBy }],
    queryFn: () => api.reporting.summary({ ...filters, groupBy }),
    placeholderData: keepPreviousData,
  });

  const rows = summary.data?.rows ?? [];

  useEffect(() => {
    onViewChange?.({ from: filters.from, to: filters.to, groupBy });
  }, [filters.from, filters.to, groupBy, onViewChange]);

  const exportCsv = useMutation({
    mutationFn: () => api.reporting.exportSummaryCsv({ ...filters, groupBy }),
    onSuccess: (csv) => downloadCsv(reportingCsvFilename("summary", filters.from, filters.to), csv),
  });

  const exportPdf = useMutation({
    mutationFn: () => api.reporting.exportSummaryPdf({ ...filters, groupBy }),
    onSuccess: (blob) =>
      downloadBlob(reportingPdfFilename("summary", filters.from, filters.to), blob),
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
    setGroupBy("customer");
    setRangeError(null);
  }

  const groupLabel =
    groupBy === "customer"
      ? t("reporting.groupCustomer")
      : groupBy === "route"
        ? t("reporting.groupRoute")
        : t("reporting.groupDay");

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
              onChange={(event) => setGroupBy(event.target.value as ReportingGroupByValue)}
              sx={{ minWidth: 170 }}
            >
              {REPORTING_GROUP_BYS.map((option) => (
                <MenuItem key={option} value={option}>
                  {option === "customer"
                    ? t("reporting.groupCustomer")
                    : option === "route"
                      ? t("reporting.groupRoute")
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
      {summary.isFetching && !summary.isLoading ? <LinearProgress /> : null}
      {summary.isError ? (
        isForbidden(summary.error) ? (
          <Alert severity="warning">{t("reporting.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={summary.error} />
        )
      ) : summary.isLoading ? (
        <LoadingBlock />
      ) : (
        <Stack spacing={2}>
          <ReportingCharts rows={rows} groupBy={groupBy} />
          {rows.length === 0 ? (
            <EmptyState title={t("reporting.empty")} description={t("reporting.emptyHint")} />
          ) : (
            <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
              <TableContainer
                sx={{
                  width: "100%",
                  maxWidth: "100%",
                  overflowX: "auto",
                  overflowY: "auto",
                }}
              >
                <Table stickyHeader size="small" sx={{ minWidth: 840 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>{groupLabel}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        {t("reporting.orderCount")}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        {t("reporting.deliveredCount")}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        {t("reporting.cancelledCount")}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        {t("reporting.revenue")}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>{t("reporting.currency")}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((row: ReportingSummaryRow, index) => (
                      <TableRow key={`${row.key}-${row.currency}-${index}`}>
                        <TableCell>
                          {groupBy === "route" && isUnroutedRouteLabel(row.label)
                            ? t("reporting.unrouted")
                            : row.label}
                        </TableCell>
                        <TableCell align="right">{row.orderCount}</TableCell>
                        <TableCell align="right">{row.deliveredCount}</TableCell>
                        <TableCell align="right">{row.cancelledCount}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                          {formatRevenue(row.revenueAmount, row.currency, i18n.language)}
                        </TableCell>
                        <TableCell>{row.currency}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Card>
          )}
        </Stack>
      )}
    </Stack>
  );
}
