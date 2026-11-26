import type { ReactNode } from "react";
import {
  Box,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type {
  ReportingKpiRow,
  ReportingOperationsRow,
  ReportingSummaryRow,
} from "@logistics/contracts";
import { formatHours, formatPercent, formatRevenue, isUnroutedRouteLabel, type SummaryGroup } from "./report.ts";

function ScrollTable({ children }: { children: ReactNode }) {
  return <Box sx={{ overflowX: "auto" }}>{children}</Box>;
}

export function SummaryTable({
  rows,
  locale,
  group,
}: {
  rows: ReportingSummaryRow[];
  locale: string;
  group: SummaryGroup;
}) {
  const { t } = useTranslation();
  return (
    <ScrollTable>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t("reports.group")}</TableCell>
            <TableCell align="right">{t("reports.orders")}</TableCell>
            <TableCell align="right">{t("reports.delivered")}</TableCell>
            <TableCell align="right">{t("reports.cancelled")}</TableCell>
            <TableCell align="right">{t("reports.revenue")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>
                {group === "route" && isUnroutedRouteLabel(row.label)
                  ? t("reports.unrouted")
                  : row.label}
              </TableCell>
              <TableCell align="right">{row.orderCount}</TableCell>
              <TableCell align="right">{row.deliveredCount}</TableCell>
              <TableCell align="right">{row.cancelledCount}</TableCell>
              <TableCell align="right">{formatRevenue(row.revenueAmount, row.currency, locale)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ScrollTable>
  );
}

export function KpiTable({ rows, locale }: { rows: ReportingKpiRow[]; locale: string }) {
  const { t } = useTranslation();
  return (
    <ScrollTable>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t("reports.group")}</TableCell>
            <TableCell align="right">{t("reports.orders")}</TableCell>
            <TableCell align="right">{t("reports.otif")}</TableCell>
            <TableCell align="right">{t("reports.perfectOrder")}</TableCell>
            <TableCell align="right">{t("reports.exceptionRate")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>{row.label}</TableCell>
              <TableCell align="right">{row.orderCount}</TableCell>
              <TableCell align="right">{formatPercent(row.otifRate, locale)}</TableCell>
              <TableCell align="right">{formatPercent(row.perfectOrderRate, locale)}</TableCell>
              <TableCell align="right">{formatPercent(row.exceptionRate, locale)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ScrollTable>
  );
}

export function OperationsTable({
  rows,
  locale,
}: {
  rows: ReportingOperationsRow[];
  locale: string;
}) {
  const { t } = useTranslation();
  return (
    <ScrollTable>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t("reports.group")}</TableCell>
            <TableCell align="right">{t("reports.orders")}</TableCell>
            <TableCell align="right">{t("reports.shipped")}</TableCell>
            <TableCell align="right">{t("reports.delivered")}</TableCell>
            <TableCell align="right">{t("reports.cancelled")}</TableCell>
            <TableCell align="right">{t("reports.avgShipHours")}</TableCell>
            <TableCell align="right">{t("reports.avgDeliveryHours")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>{row.label}</TableCell>
              <TableCell align="right">{row.orderCount}</TableCell>
              <TableCell align="right">{row.shippedCount}</TableCell>
              <TableCell align="right">{row.deliveredCount}</TableCell>
              <TableCell align="right">{row.cancelledCount}</TableCell>
              <TableCell align="right">{formatHours(row.avgShipHours, locale)}</TableCell>
              <TableCell align="right">{formatHours(row.avgDeliveryHours, locale)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ScrollTable>
  );
}

export function EmptyReport() {
  const { t } = useTranslation();
  return (
    <Typography variant="body2" color="text.secondary">
      {t("reports.empty")}
    </Typography>
  );
}
