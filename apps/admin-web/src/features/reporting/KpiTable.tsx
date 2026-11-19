import {
  Card,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReportingKpiRow } from "@logistics/contracts";
import { formatPercent, type ReportingOperationsGroupByValue } from "./report.ts";

export interface KpiTableProps {
  rows: readonly ReportingKpiRow[];
  groupBy: ReportingOperationsGroupByValue;
}

export default function KpiTable({ rows, groupBy }: KpiTableProps) {
  const { t, i18n } = useTranslation();
  const groupLabel =
    groupBy === "warehouse"
      ? t("reporting.groupWarehouse")
      : groupBy === "customer"
        ? t("reporting.groupCustomer")
        : t("reporting.groupDay");

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer
        sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}
      >
        <Table stickyHeader size="small" sx={{ minWidth: 960 }}>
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
                {t("reporting.kpiPromisedDelivered")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiOnTimeDelivered")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiPerfectOrders")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiExceptions")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiOtif")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiPerfectOrderRate")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.kpiExceptionRate")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row, index) => (
              <TableRow key={`${row.key}-${index}`}>
                <TableCell>{row.label}</TableCell>
                <TableCell align="right">{row.orderCount}</TableCell>
                <TableCell align="right">{row.deliveredCount}</TableCell>
                <TableCell align="right">{row.promisedDeliveredCount}</TableCell>
                <TableCell align="right">{row.onTimeDeliveredCount}</TableCell>
                <TableCell align="right">{row.perfectOrderCount}</TableCell>
                <TableCell align="right">{row.exceptionCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatPercent(row.otifRate, i18n.language) ?? "-"}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatPercent(row.perfectOrderRate, i18n.language) ?? "-"}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatPercent(row.exceptionRate, i18n.language) ?? "-"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
