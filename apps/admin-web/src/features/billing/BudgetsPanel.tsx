import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "./aging.ts";
import BudgetDialog from "./BudgetDialog.tsx";
import BudgetsTable from "./BudgetsTable.tsx";
import BudgetVarianceTable from "./BudgetVarianceTable.tsx";
import {
  defaultBudgetVariancePeriod,
  validateBudgetVarianceRange,
  type BudgetRecord,
  type BudgetVarianceRangeError,
} from "./budgets.ts";

interface VariancePeriod {
  from: string;
  to: string;
}

export default function BudgetsPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "billing:write");
  const defaults = defaultBudgetVariancePeriod();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BudgetRecord | null>(null);
  const [varianceDraft, setVarianceDraft] = useState<VariancePeriod>(defaults);
  const [varianceFilters, setVarianceFilters] = useState<VariancePeriod>(defaults);
  const [rangeError, setRangeError] = useState<BudgetVarianceRangeError | null>(null);

  const budgets = useQuery({
    queryKey: ["budgets"],
    queryFn: () => api.billing.budgets.list(),
  });

  const variance = useQuery({
    queryKey: ["budgetVariance", varianceFilters],
    queryFn: () => api.billing.budgets.variance(varianceFilters),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: (budget: BudgetRecord) => api.billing.budgets.remove(budget.id),
    onSuccess: async () => {
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ["budgets"] });
      await queryClient.invalidateQueries({ queryKey: ["budgetVariance"] });
    },
  });

  const rows = budgets.data?.items ?? [];
  const varianceRows = variance.data?.rows ?? [];

  function openCreate(): void {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(budget: BudgetRecord): void {
    setEditing(budget);
    setDialogOpen(true);
  }

  function applyVariance(): void {
    const error = validateBudgetVarianceRange(varianceDraft.from, varianceDraft.to);
    setRangeError(error);
    if (error) return;
    setVarianceFilters({ ...varianceDraft });
  }

  function resetVariance(): void {
    const period = defaultBudgetVariancePeriod();
    setVarianceDraft(period);
    setVarianceFilters(period);
    setRangeError(null);
  }

  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="flex-end">
        {canWrite ? (
          <Button variant="contained" onClick={openCreate}>
            {t("billing.newBudget")}
          </Button>
        ) : null}
      </Stack>

      {!canWrite ? <Alert severity="info">{t("billing.readOnlyBudgets")}</Alert> : null}

      <Typography variant="subtitle2">{t("billing.budgets")}</Typography>
      {budgets.isError ? (
        isForbidden(budgets.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={budgets.error} />
        )
      ) : budgets.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState title={t("billing.budgetEmpty")} description={t("billing.budgetEmptyHint")} />
      ) : (
        <BudgetsTable
          rows={rows}
          canWrite={canWrite}
          deletingId={remove.isPending ? deleteTarget?.id : null}
          onEdit={openEdit}
          onDelete={(budget) => {
            remove.reset();
            setDeleteTarget(budget);
          }}
        />
      )}

      <Typography variant="subtitle2" sx={{ pt: 1 }}>
        {t("billing.budgetVariance")}
      </Typography>
      <Card sx={{ p: 2 }}>
        <Stack
          component="form"
          spacing={1.5}
          onSubmit={(event) => {
            event.preventDefault();
            applyVariance();
          }}
        >
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <TextField
              type="date"
              size="small"
              label={t("billing.budgetFrom")}
              value={varianceDraft.from}
              onChange={(event) => {
                setVarianceDraft((current) => ({ ...current, from: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "fromInvalid"}
              helperText={
                rangeError === "fromInvalid" ? t("billing.errors.fromInvalid") : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              type="date"
              size="small"
              label={t("billing.budgetTo")}
              value={varianceDraft.to}
              onChange={(event) => {
                setVarianceDraft((current) => ({ ...current, to: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "toInvalid" || rangeError === "rangeInvalid"}
              helperText={
                rangeError === "rangeInvalid"
                  ? t("billing.errors.rangeInvalid")
                  : rangeError === "toInvalid"
                    ? t("billing.errors.toInvalid")
                    : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <Button type="submit" variant="contained">
              {t("billing.budgetSearch")}
            </Button>
            <Button onClick={resetVariance}>{t("billing.budgetReset")}</Button>
          </Stack>
        </Stack>
      </Card>

      {variance.isFetching && !variance.isLoading ? <LinearProgress /> : null}
      {variance.isError ? (
        isForbidden(variance.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={variance.error} />
        )
      ) : variance.isLoading ? (
        <LoadingBlock />
      ) : varianceRows.length === 0 ? (
        <EmptyState title={t("billing.budgetVarianceEmpty")} />
      ) : (
        <BudgetVarianceTable rows={varianceRows} />
      )}

      <BudgetDialog
        open={dialogOpen}
        budget={editing}
        budgets={rows}
        onClose={() => setDialogOpen(false)}
      />

      <Dialog open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("billing.deleteBudget")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("billing.deleteBudgetConfirm", {
              period: `${deleteTarget?.periodFrom ?? ""} - ${deleteTarget?.periodTo ?? ""}`,
              currency: deleteTarget?.currency ?? "",
            })}
          </Typography>
          {remove.isError ? <ErrorBlock error={remove.error} /> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={remove.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={remove.isPending}
            onClick={() => deleteTarget && remove.mutate(deleteTarget)}
          >
            {t("billing.deleteBudget")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
