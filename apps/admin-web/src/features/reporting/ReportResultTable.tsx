import {
  Card,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  Stack,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReportingDefinitionRun } from "@logistics/api-client";
import type {
  ReportingKpi,
  ReportingOperations,
  ReportingSummary,
} from "@logistics/contracts";
import { EmptyState } from "@logistics/ui-kit";
import { GROUP_BY_LABEL_KEYS } from "./report-definitions.ts";
import {
  formatHours,
  formatPercent,
  formatRevenue,
  isUnroutedRouteLabel,
} from "./report.ts";

export interface ReportResultTableProps {
  result: ReportingDefinitionRun;
}

export default function ReportResultTable({ result }: ReportResultTableProps) {
  const { t, i18n } = useTranslation();
  const groupLabel = t(GROUP_BY_LABEL_KEYS[result.report.groupBy]);
  const source = result.definition.source;
  const isEmpty = result.report.rows.length === 0;

  const hours = (value: number | null) => {
    const formatted = formatHours(value, i18n.language);
    return formatted === null ? "-" : t("reporting.hours", { value: formatted });
  };

  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2">{result.definition.name}</Typography>
      <Typography variant="caption" color="text.secondary">
        {result.report.from} - {result.report.to}
      </Typography>
      {isEmpty ? (
        <EmptyState
          title={t("reporting.definitionResultEmpty")}
          description={t("reporting.definitionResultEmptyHint")}
        />
      ) : source === "summary" ? (
        <SummaryResultTable
          report={result.report as ReportingSummary}
          groupLabel={groupLabel}
          locale={i18n.language}
        />
      ) : source === "operations" ? (
        <OperationsResultTable
          report={result.report as ReportingOperations}
          groupLabel={groupLabel}
          hours={hours}
        />
      ) : (
        <KpiResultTable
          report={result.report as ReportingKpi}
          groupLabel={groupLabel}
          locale={i18n.language}
        />
      )}
    </Stack>
  );
}

function SummaryResultTable({
  report,
  groupLabel,
  locale,
}: {
  report: ReportingSummary;
  groupLabel: string;
  locale: string;
}) {
  const { t } = useTranslation();
  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto" }}>
        <Table size="small" sx={{ minWidth: 840 }}>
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
            {report.rows.map((row, index) => (
              <TableRow key={`${row.key}-${row.currency}-${index}`}>
                <TableCell>
                  {report.groupBy === "route" && isUnroutedRouteLabel(row.label)
                    ? t("reporting.unrouted")
                    : row.label}
                </TableCell>
                <TableCell align="right">{row.orderCount}</TableCell>
                <TableCell align="right">{row.deliveredCount}</TableCell>
                <TableCell align="right">{row.cancelledCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatRevenue(row.revenueAmount, row.currency, locale)}
                </TableCell>
                <TableCell>{row.currency}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}

function OperationsResultTable({
  report,
  groupLabel,
  hours,
}: {
  report: ReportingOperations;
  groupLabel: string;
  hours: (value: number | null) => string;
}) {
  const { t } = useTranslation();
  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto" }}>
        <Table size="small" sx={{ minWidth: 960 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{groupLabel}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.orderCount")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.shippedCount")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.deliveredCount")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.cancelledCount")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.avgShipHours")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.avgDeliveryHours")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {report.rows.map((row, index) => (
              <TableRow key={`${row.key}-${index}`}>
                <TableCell>{row.label}</TableCell>
                <TableCell align="right">{row.orderCount}</TableCell>
                <TableCell align="right">{row.shippedCount}</TableCell>
                <TableCell align="right">{row.deliveredCount}</TableCell>
                <TableCell align="right">{row.cancelledCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {hours(row.avgShipHours)}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {hours(row.avgDeliveryHours)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}

function KpiResultTable({
  report,
  groupLabel,
  locale,
}: {
  report: ReportingKpi;
  groupLabel: string;
  locale: string;
}) {
  const { t } = useTranslation();
  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto" }}>
        <Table size="small" sx={{ minWidth: 1080 }}>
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
                {t("reporting.kpiOtif")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiPerfectOrders")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiPerfectOrderRate")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiExceptions")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiExceptionRate")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {report.rows.map((row, index) => (
              <TableRow key={`${row.key}-${index}`}>
                <TableCell>{row.label}</TableCell>
                <TableCell align="right">{row.orderCount}</TableCell>
                <TableCell align="right">{row.deliveredCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatPercent(row.otifRate, locale) ?? "-"}
                </TableCell>
                <TableCell align="right">{row.perfectOrderCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatPercent(row.perfectOrderRate, locale) ?? "-"}
                </TableCell>
                <TableCell align="right">{row.exceptionCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatPercent(row.exceptionRate, locale) ?? "-"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
