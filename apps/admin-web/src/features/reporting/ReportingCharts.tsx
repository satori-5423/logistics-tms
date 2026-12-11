import { useMemo, useState } from "react";
import { Box, Card, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReportingSummaryRow } from "@logistics/contracts";
import { BarChart, PieChart } from "@logistics/ui-kit";
import type { ReportingGroupByValue } from "./report.ts";
import {
  summaryChartPoints,
  type SummaryChartMetric,
} from "./reporting-charts.ts";

export interface ReportingChartsProps {
  rows: readonly ReportingSummaryRow[];
  groupBy: ReportingGroupByValue;
}

export default function ReportingCharts({ rows, groupBy }: ReportingChartsProps) {
  const { t } = useTranslation();
  const [metric, setMetric] = useState<SummaryChartMetric>("orders");

  const groupLabel =
    groupBy === "customer"
      ? t("reporting.groupCustomer")
      : groupBy === "route"
        ? t("reporting.groupRoute")
        : t("reporting.groupDay");
  const metricLabel = metric === "orders" ? t("reporting.orderCount") : t("reporting.revenue");
  const points = useMemo(
    () => summaryChartPoints(rows, metric, groupBy, t("reporting.unrouted")),
    [groupBy, metric, rows, t],
  );

  return (
    <Card sx={{ p: 2, minWidth: 0, maxWidth: "100%" }}>
      <Stack spacing={1.5}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          justifyContent="space-between"
          alignItems={{ xs: "flex-start", sm: "center" }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2">{t("reporting.chartsTitle")}</Typography>
            <Typography variant="caption" color="text.secondary">
              {t("reporting.chartsHint")}
            </Typography>
          </Box>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={metric}
            aria-label={t("reporting.chartMetricAria")}
            onChange={(_event, next: SummaryChartMetric | null) => {
              if (next === "orders" || next === "revenue") setMetric(next);
            }}
          >
            <ToggleButton value="orders">{t("reporting.orderCount")}</ToggleButton>
            <ToggleButton value="revenue">{t("reporting.revenue")}</ToggleButton>
          </ToggleButtonGroup>
        </Stack>

        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" },
            gap: 2,
            minWidth: 0,
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" gutterBottom>
              {t("reporting.chartBarTitle")}
            </Typography>
            <BarChart
              items={points}
              height={240}
              ariaLabel={t("reporting.chartBarAria", {
                metric: metricLabel,
                group: groupLabel,
              })}
            />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" gutterBottom>
              {t("reporting.chartPieTitle")}
            </Typography>
            <PieChart
              slices={points}
              size={220}
              ariaLabel={t("reporting.chartPieAria", {
                metric: metricLabel,
                group: groupLabel,
              })}
            />
          </Box>
        </Box>
      </Stack>
    </Card>
  );
}
