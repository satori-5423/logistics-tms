import {
  Button,
  Card,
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
import type { BudgetRecord } from "./budgets.ts";
import { formatMoney, formatTimestamp } from "./format.ts";

export interface BudgetsTableProps {
  rows: readonly BudgetRecord[];
  canWrite: boolean;
  deletingId?: string | null;
  onEdit: (budget: BudgetRecord) => void;
  onDelete: (budget: BudgetRecord) => void;
}

export default function BudgetsTable({
  rows,
  canWrite,
  deletingId,
  onEdit,
  onDelete,
}: BudgetsTableProps) {
  const { t, i18n } = useTranslation();

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
        <Table size="small" sx={{ minWidth: canWrite ? 900 : 760 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.period")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.currency")}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("billing.budgetAmount")}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.budgetNote")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.createdAt")}</TableCell>
              {canWrite ? <TableCell align="right" /> : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((budget) => (
              <TableRow key={budget.id}>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  {budget.periodFrom} - {budget.periodTo}
                </TableCell>
                <TableCell>{budget.currency}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {formatMoney({ amount: budget.amount, currency: budget.currency })}
                </TableCell>
                <TableCell sx={{ maxWidth: 260 }}>
                  <Typography variant="body2" noWrap title={budget.note ?? undefined}>
                    {budget.note ?? "-"}
                  </Typography>
                </TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  {formatTimestamp(budget.createdAt, i18n.language)}
                </TableCell>
                {canWrite ? (
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                      <Button size="small" onClick={() => onEdit(budget)}>
                        {t("billing.editBudget")}
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        disabled={deletingId === budget.id}
                        onClick={() => onDelete(budget)}
                      >
                        {t("billing.deleteBudget")}
                      </Button>
                    </Stack>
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
