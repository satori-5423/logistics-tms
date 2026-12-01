import {
  Card,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@logistics/i18n";
import type { BudgetVarianceRecordRow } from "./budgets.ts";
import { formatMoney } from "./format.ts";

export interface BudgetVarianceTableProps {
  rows: readonly BudgetVarianceRecordRow[];
}

export default function BudgetVarianceTable({ rows }: BudgetVarianceTableProps) {
  const { t, i18n } = useTranslation();

  const utilization = (value: number | null) => {
    if (value === null) return "-";
    return formatNumber(value, {
      locale: i18n.language,
      style: "percent",
      maximumFractionDigits: 1,
    });
  };

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
        <Table size="small" sx={{ minWidth: 900 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.currency")}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.budget")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.budgetActualRevenue")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.budgetActualCost")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.budgetDifference")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.budgetUtilization")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.currency}>
                <TableCell>{row.currency}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatMoney({ amount: row.budget, currency: row.currency })}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatMoney({ amount: row.revenue, currency: row.currency })}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatMoney({ amount: row.cost, currency: row.currency })}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  <Typography
                    variant="body2"
                    color={row.difference < 0 ? "error" : "text.primary"}
                  >
                    {formatMoney({ amount: row.difference, currency: row.currency })}
                  </Typography>
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {utilization(row.utilization)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
