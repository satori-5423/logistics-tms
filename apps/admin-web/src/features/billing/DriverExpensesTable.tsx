import {
  Button,
  Card,
  Chip,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DriverExpense, DriverExpenseStatus } from "@logistics/api-client";
import { formatMoney } from "./format.ts";

export interface DriverExpensesTableProps {
  rows: readonly DriverExpense[];
  canWrite: boolean;
  onApprove: (expense: DriverExpense) => void;
  onReject: (expense: DriverExpense) => void;
}

const STATUS_COLOR: Record<DriverExpenseStatus, "warning" | "success" | "error"> = {
  SUBMITTED: "warning",
  APPROVED: "success",
  REJECTED: "error",
};

export default function DriverExpensesTable({
  rows,
  canWrite,
  onApprove,
  onReject,
}: DriverExpensesTableProps) {
  const { t } = useTranslation();

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
        <Table size="small" sx={{ minWidth: canWrite ? 1280 : 1120 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.waybill")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.driver")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.category")}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.amount")}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.incurredOn")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.driverExpenseNote")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.status")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.reviewNote")}</TableCell>
              {canWrite ? <TableCell align="right" /> : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((expense) => (
              <TableRow key={expense.id}>
                <TableCell sx={{ whiteSpace: "nowrap" }}>{expense.waybillNo}</TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>{expense.driverUserId}</TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    variant="outlined"
                    label={t(`billing.driverExpenseCategory.${expense.category}`)}
                  />
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatMoney({ amount: expense.amount, currency: expense.currency })}
                </TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>{expense.incurredOn}</TableCell>
                <TableCell sx={{ maxWidth: 220 }}>
                  <Typography variant="body2" noWrap title={expense.note ?? undefined}>
                    {expense.note ?? "-"}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={STATUS_COLOR[expense.status]}
                    label={t(`billing.driverExpenseStatus.${expense.status}`)}
                  />
                </TableCell>
                <TableCell sx={{ maxWidth: 220 }}>
                  <Typography variant="body2" noWrap title={expense.reviewNote ?? undefined}>
                    {expense.reviewNote ?? "-"}
                  </Typography>
                </TableCell>
                {canWrite ? (
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {expense.status === "SUBMITTED" ? (
                      <Stack direction="row" spacing={1} justifyContent="flex-end">
                        <Button
                          size="small"
                          color="success"
                          onClick={() => onApprove(expense)}
                        >
                          {t("billing.approve")}
                        </Button>
                        <Button size="small" color="error" onClick={() => onReject(expense)}>
                          {t("billing.reject")}
                        </Button>
                      </Stack>
                    ) : null}
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
