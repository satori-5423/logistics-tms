import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import { EmptyReport, KpiTable, OperationsTable, SummaryTable } from "../features/reports/ReportTables.tsx";
import {
  OPERATIONS_GROUPS,
  SUMMARY_GROUPS,
  defaultReportPeriod,
  formatRevenue,
  validateReportRange,
  type OperationsGroup,
  type SummaryGroup,
} from "../features/reports/report.ts";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ minWidth: 120 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h6">{value}</Typography>
    </Box>
  );
}

export default function ReportsPage() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const initial = defaultReportPeriod();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [applied, setApplied] = useState(initial);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [summaryGroup, setSummaryGroup] = useState<SummaryGroup>("day");
  const [operationsGroup, setOperationsGroup] = useState<OperationsGroup>("day");

  const summary = useQuery({
    queryKey: ["customer-reports", "summary", applied.from, applied.to, summaryGroup],
    queryFn: () => api.customer.reports.summary({ ...applied, groupBy: summaryGroup }),
  });
  const kpi = useQuery({
    queryKey: ["customer-reports", "kpi", applied.from, applied.to, operationsGroup],
    queryFn: () => api.customer.reports.kpi({ ...applied, groupBy: operationsGroup }),
  });
  const operations = useQuery({
    queryKey: ["customer-reports", "operations", applied.from, applied.to, operationsGroup],
    queryFn: () => api.customer.reports.operations({ ...applied, groupBy: operationsGroup }),
  });

  function apply() {
    const error = validateReportRange(from, to);
    if (error === "fromInvalid") {
      setRangeError(t("reports.invalidFrom"));
      return;
    }
    if (error === "toInvalid") {
      setRangeError(t("reports.invalidTo"));
      return;
    }
    if (error === "rangeInvalid") {
      setRangeError(t("reports.invalidRange"));
      return;
    }
    setRangeError(null);
    setApplied({ from, to });
  }

  const summaryRows = summary.data?.rows ?? [];
  const totals = summaryRows.reduce(
    (acc, row) => ({
      orders: acc.orders + row.orderCount,
      delivered: acc.delivered + row.deliveredCount,
      cancelled: acc.cancelled + row.cancelledCount,
      revenue: acc.revenue + row.revenueAmount,
      currency: row.currency,
    }),
    { orders: 0, delivered: 0, cancelled: 0, revenue: 0, currency: "CNY" },
  );

  return (
    <Page title={t("reports.title")} subtitle={t("reports.subtitle")}>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2} flexWrap="wrap" useFlexGap>
              <TextField
                type="date"
                label={t("reports.from")}
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ minWidth: 150, flex: "1 1 160px" }}
              />
              <TextField
                type="date"
                label={t("reports.to")}
                value={to}
                onChange={(event) => setTo(event.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ minWidth: 150, flex: "1 1 160px" }}
              />
              <TextField
                select
                label={t("reports.summaryGroupBy")}
                value={summaryGroup}
                onChange={(event) => setSummaryGroup(event.target.value as SummaryGroup)}
                sx={{ minWidth: 160, flex: "1 1 180px" }}
              >
                {SUMMARY_GROUPS.map((group) => (
                  <MenuItem key={group} value={group}>
                    {t(`reports.group_${group}`)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                label={t("reports.operationsGroupBy")}
                value={operationsGroup}
                onChange={(event) => setOperationsGroup(event.target.value as OperationsGroup)}
                sx={{ minWidth: 160, flex: "1 1 180px" }}
              >
                {OPERATIONS_GROUPS.map((group) => (
                  <MenuItem key={group} value={group}>
                    {t(`reports.group_${group}`)}
                  </MenuItem>
                ))}
              </TextField>
              <Button variant="contained" onClick={apply} sx={{ alignSelf: { sm: "center" } }}>
                {t("reports.apply")}
              </Button>
            </Stack>
            {rangeError ? <Alert severity="error">{rangeError}</Alert> : null}
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" gutterBottom>
            {t("reports.summaryTitle")}
          </Typography>
          {summary.isLoading ? (
            <LoadingBlock height={140} />
          ) : summary.isError ? (
            <ErrorBlock error={summary.error} />
          ) : summaryRows.length === 0 ? (
            <EmptyReport />
          ) : (
            <Stack spacing={2}>
              <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
                <Stat label={t("reports.orders")} value={String(totals.orders)} />
                <Stat label={t("reports.delivered")} value={String(totals.delivered)} />
                <Stat label={t("reports.cancelled")} value={String(totals.cancelled)} />
                <Stat
                  label={t("reports.revenue")}
                  value={formatRevenue(totals.revenue, totals.currency, i18n.language)}
                />
              </Stack>
              <SummaryTable rows={summaryRows} locale={i18n.language} group={summaryGroup} />
            </Stack>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" gutterBottom>
            {t("reports.kpiTitle")}
          </Typography>
          {kpi.isLoading ? (
            <LoadingBlock height={140} />
          ) : kpi.isError ? (
            <ErrorBlock error={kpi.error} />
          ) : (kpi.data?.rows.length ?? 0) === 0 ? (
            <EmptyReport />
          ) : (
            <KpiTable rows={kpi.data!.rows} locale={i18n.language} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" gutterBottom>
            {t("reports.operationsTitle")}
          </Typography>
          {operations.isLoading ? (
            <LoadingBlock height={140} />
          ) : operations.isError ? (
            <ErrorBlock error={operations.error} />
          ) : (operations.data?.rows.length ?? 0) === 0 ? (
            <EmptyReport />
          ) : (
            <OperationsTable rows={operations.data!.rows} locale={i18n.language} />
          )}
        </CardContent>
      </Card>
    </Page>
  );
}
