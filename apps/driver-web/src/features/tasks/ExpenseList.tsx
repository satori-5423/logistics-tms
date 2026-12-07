import { Box, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DriverExpense, DriverExpenseStatus } from "@logistics/api-client";
import { formatDate, formatMoney } from "@logistics/i18n";
import { EmptyBlock } from "../../components.tsx";

const STATUS_COLOR: Record<DriverExpenseStatus, "warning" | "success" | "error"> = {
  SUBMITTED: "warning",
  APPROVED: "success",
  REJECTED: "error",
};

export default function ExpenseList({ items }: { items: DriverExpense[] }) {
  const { t, i18n } = useTranslation();

  if (items.length === 0) {
    return <EmptyBlock title={t("tasks.expensesEmpty")} />;
  }

  return (
    <Stack spacing={1}>
      {items.map((expense) => (
        <Box key={expense.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            alignItems={{ xs: "flex-start", sm: "center" }}
            justifyContent="space-between"
            flexWrap="wrap"
            useFlexGap
          >
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="subtitle2">
                {t(`tasks.expenseCategories.${expense.category}`)}
              </Typography>
              <Typography variant="body2">
                {formatMoney(
                  { amount: expense.amount, currency: expense.currency },
                  { locale: i18n.language },
                )}
              </Typography>
              <Chip
                size="small"
                variant="outlined"
                color={STATUS_COLOR[expense.status]}
                label={t(`tasks.expenseStatus.${expense.status}`)}
              />
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {formatDate(expense.incurredOn, { locale: i18n.language })}
            </Typography>
          </Stack>
          {expense.note ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {expense.note}
            </Typography>
          ) : null}
          {expense.reviewNote ? (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              {t("tasks.expenseReviewNote")}: {expense.reviewNote}
            </Typography>
          ) : null}
        </Box>
      ))}
    </Stack>
  );
}
