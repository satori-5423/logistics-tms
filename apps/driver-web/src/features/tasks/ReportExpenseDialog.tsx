import { useState, type FormEvent } from "react";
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
import { useTranslation } from "react-i18next";
import type { DriverExpenseCategory } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CURRENCIES,
  currencyFractionDigits,
  expenseInput,
  expenseProblem,
  initialExpenseForm,
  type ExpenseCurrency,
  type ExpenseForm,
} from "./expense-form.ts";

export interface ReportExpenseDialogProps {
  waybillNo: string;
  onClose: () => void;
  onCreated: () => void;
}

const PROBLEM_KEYS: Record<string, string> = {
  amountRequired: "tasks.expenseAmountRequired",
  amountInvalid: "tasks.expenseAmountInvalid",
  amountTooLarge: "tasks.expenseAmountTooLarge",
  dateRequired: "tasks.expenseDateRequired",
  noteTooLong: "tasks.expenseNoteTooLong",
};

export default function ReportExpenseDialog({
  waybillNo,
  onClose,
  onCreated,
}: ReportExpenseDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [form, setForm] = useState<ExpenseForm>(() => initialExpenseForm());
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function set<K extends keyof ExpenseForm>(field: K, value: ExpenseForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setProblem(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = expenseProblem(form);
    if (issue) {
      setProblem(t(PROBLEM_KEYS[issue] ?? "tasks.expenseAmountInvalid"));
      return;
    }
    setProblem(null);
    setSaving(true);
    setError(null);
    try {
      await api.driver.addExpense(waybillNo, expenseInput(form));
      onCreated();
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t("tasks.expenseReportTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label={t("tasks.expenseCategory")}
              value={form.category}
              onChange={(event) => set("category", event.target.value as DriverExpenseCategory)}
              fullWidth
            >
              {EXPENSE_CATEGORIES.map((category) => (
                <MenuItem key={category} value={category}>
                  {t(`tasks.expenseCategories.${category}`)}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label={t("tasks.expenseAmount")}
                value={form.amount}
                onChange={(event) => set("amount", event.target.value)}
                helperText={t("tasks.expenseAmountHint", {
                  decimals: currencyFractionDigits(form.currency),
                })}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                fullWidth
              />
              <TextField
                select
                label={t("tasks.expenseCurrency")}
                value={form.currency}
                onChange={(event) => set("currency", event.target.value as ExpenseCurrency)}
                sx={{ minWidth: { sm: 130 } }}
                fullWidth
              >
                {EXPENSE_CURRENCIES.map((currency) => (
                  <MenuItem key={currency} value={currency}>
                    {currency}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField
              type="date"
              label={t("tasks.expenseIncurredOn")}
              value={form.incurredOn}
              onChange={(event) => set("incurredOn", event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              required
              fullWidth
            />
            <TextField
              label={t("tasks.expenseNote")}
              value={form.note}
              onChange={(event) => set("note", event.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            {problem ? <Alert severity="error">{problem}</Alert> : null}
            {error ? <ErrorBlock error={error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {saving ? t("tasks.saving") : t("tasks.reportExpense")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
