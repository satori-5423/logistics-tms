import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CreateBudgetInput } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  budgetDraft,
  defaultBudgetVariancePeriod,
  isBudgetConflict,
  toBudgetInput,
  validateBudgetDraft,
  type BudgetDraft,
  type BudgetDraftError,
  type BudgetRecord,
} from "./budgets.ts";
import { currencyMinorDigits } from "./rate-cards.ts";
import { STATEMENT_CURRENCIES } from "./statement-draft.ts";

export interface BudgetDialogProps {
  open: boolean;
  budget: BudgetRecord | null;
  budgets: readonly BudgetRecord[];
  onClose: () => void;
}

function emptyDraft(): BudgetDraft {
  const period = defaultBudgetVariancePeriod();
  return {
    periodFrom: period.from,
    periodTo: period.to,
    currency: "CNY",
    amount: "",
    note: "",
  };
}

export default function BudgetDialog({ open, budget, budgets, onClose }: BudgetDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<BudgetDraft>(emptyDraft);
  const [draftError, setDraftError] = useState<BudgetDraftError | null>(null);

  const save = useMutation({
    mutationFn: (input: CreateBudgetInput) =>
      budget
        ? api.billing.budgets.update(budget.id, input)
        : api.billing.budgets.create(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["budgets"] });
      await queryClient.invalidateQueries({ queryKey: ["budgetVariance"] });
      onClose();
    },
  });

  useEffect(() => {
    if (!open) return;
    setDraft(budget ? budgetDraft(budget) : emptyDraft());
    setDraftError(null);
    save.reset();
  }, [open, budget]);

  function update(patch: Partial<BudgetDraft>): void {
    setDraft((current) => ({ ...current, ...patch }));
    setDraftError(null);
  }

  function submit(): void {
    const error = validateBudgetDraft(draft, budgets, budget?.id);
    setDraftError(error);
    if (error !== null) return;
    save.mutate(toBudgetInput(draft));
  }

  const digits = currencyMinorDigits(draft.currency);

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!save.isPending) onClose();
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>{t(budget ? "billing.editBudget" : "billing.newBudget")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              type="date"
              required
              fullWidth
              label={t("billing.periodStart")}
              value={draft.periodFrom}
              onChange={(event) => update({ periodFrom: event.target.value })}
              error={draftError === "periodFromInvalid" || draftError === "periodOrder"}
              helperText={
                draftError === "periodFromInvalid"
                  ? t("billing.errors.periodStartInvalid")
                  : draftError === "periodOrder"
                    ? t("billing.errors.periodOrder")
                    : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              required
              fullWidth
              label={t("billing.periodEnd")}
              value={draft.periodTo}
              onChange={(event) => update({ periodTo: event.target.value })}
              error={
                draftError === "periodToInvalid" ||
                draftError === "periodOrder" ||
                draftError === "conflict"
              }
              helperText={
                draftError === "periodToInvalid"
                  ? t("billing.errors.periodEndInvalid")
                  : draftError === "periodOrder"
                    ? t("billing.errors.periodOrder")
                    : draftError === "conflict"
                      ? t("billing.errors.budgetConflict")
                      : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              select
              required
              label={t("billing.currency")}
              value={draft.currency}
              onChange={(event) => update({ currency: event.target.value })}
              error={draftError === "currencyInvalid"}
              helperText={
                draftError === "currencyInvalid" ? t("billing.errors.currencyInvalid") : undefined
              }
              sx={{ minWidth: 150 }}
            >
              {STATEMENT_CURRENCIES.map((code) => (
                <MenuItem key={code} value={code}>
                  {code}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              required
              fullWidth
              type="number"
              label={t("billing.budgetAmount")}
              value={draft.amount}
              onChange={(event) => update({ amount: event.target.value })}
              error={draftError === "amountInvalid"}
              helperText={
                draftError === "amountInvalid" ? t("billing.errors.budgetAmount") : undefined
              }
              slotProps={{ htmlInput: { min: 0, step: 10 ** -digits } }}
            />
          </Stack>
          <TextField
            multiline
            minRows={2}
            label={t("billing.budgetNote")}
            value={draft.note}
            onChange={(event) => update({ note: event.target.value })}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />
          {save.isError ? (
            isBudgetConflict(save.error) ? (
              <Alert severity="error">{t("billing.errors.budgetConflict")}</Alert>
            ) : (
              <ErrorBlock error={save.error} />
            )
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>
          {t("actions.cancel")}
        </Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t(budget ? "actions.save" : "actions.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
