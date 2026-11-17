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
import type { ReportingOperationsRow } from "@logistics/contracts";
import { formatHours, type ReportingOperationsGroupByValue } from "./report.ts";

export interface OperationsTableProps {
  rows: readonly ReportingOperationsRow[];
  groupBy: ReportingOperationsGroupByValue;
}

export default function OperationsTable({ rows, groupBy }: OperationsTableProps) {
  const { t, i18n } = useTranslation();
  const groupLabel =
    groupBy === "warehouse"
      ? t("reporting.groupWarehouse")
      : groupBy === "customer"
        ? t("reporting.groupCustomer")
        : t("reporting.groupDay");

  const hours = (value: number | null) => {
    const formatted = formatHours(value, i18n.language);
    return formatted === null ? "-" : t("reporting.hours", { value: formatted });
  };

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
            {rows.map((row, index) => (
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
