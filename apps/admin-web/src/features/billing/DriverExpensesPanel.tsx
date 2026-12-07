import { useState } from "react";
import { Alert, Card, LinearProgress, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DriverExpense } from "@logistics/api-client";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "./aging.ts";
import DriverExpenseReviewDialog, {
  type DriverExpenseDecision,
} from "./DriverExpenseReviewDialog.tsx";
import DriverExpensesTable from "./DriverExpensesTable.tsx";
import {
  DRIVER_EXPENSE_STATUSES,
  type DriverExpenseStatusFilter,
} from "./driver-expenses.ts";

export default function DriverExpensesPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const canWrite = hasPermission(principal, "billing:write");
  const [statusFilter, setStatusFilter] = useState<DriverExpenseStatusFilter>("");
  const [reviewTarget, setReviewTarget] = useState<DriverExpense | null>(null);
  const [decision, setDecision] = useState<DriverExpenseDecision | null>(null);
  const [notice, setNotice] = useState(false);

  const expenses = useQuery({
    queryKey: ["billing", "driverExpenses", statusFilter],
    queryFn: () =>
      api.billing.driverExpenses.list(statusFilter ? { status: statusFilter } : {}),
    placeholderData: keepPreviousData,
  });

  const rows = expenses.data?.items ?? [];

  function openReview(expense: DriverExpense, next: DriverExpenseDecision): void {
    setReviewTarget(expense);
    setDecision(next);
    setNotice(false);
  }

  function closeReview(): void {
    setReviewTarget(null);
    setDecision(null);
  }

  return (
    <Stack spacing={2}>
      <Typography variant="subtitle2">{t("billing.driverExpenses")}</Typography>

      <Card sx={{ p: 2 }}>
        <TextField
          select
          size="small"
          label={t("billing.filterStatus")}
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as DriverExpenseStatusFilter)
          }
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="">{t("billing.allStatuses")}</MenuItem>
          {DRIVER_EXPENSE_STATUSES.map((status) => (
            <MenuItem key={status} value={status}>
              {t(`billing.driverExpenseStatus.${status}`)}
            </MenuItem>
          ))}
        </TextField>
      </Card>

      {notice ? (
        <Alert severity="success">{t("billing.driverExpenseReviewed")}</Alert>
      ) : null}
      {expenses.isFetching && !expenses.isLoading ? <LinearProgress /> : null}
      {expenses.isError ? (
        isForbidden(expenses.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={expenses.error} />
        )
      ) : expenses.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t("billing.driverExpensesEmpty")}
          description={t("billing.driverExpensesEmptyHint")}
        />
      ) : (
        <DriverExpensesTable
          rows={rows}
          canWrite={canWrite}
          onApprove={(expense) => openReview(expense, "APPROVED")}
          onReject={(expense) => openReview(expense, "REJECTED")}
        />
      )}

      <DriverExpenseReviewDialog
        expense={reviewTarget}
        decision={decision}
        onClose={closeReview}
        onReviewed={() => setNotice(true)}
      />
    </Stack>
  );
}
