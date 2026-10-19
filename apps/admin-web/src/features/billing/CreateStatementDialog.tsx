import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CreateStatementInput, Customer, Statement } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  defaultStatementPeriod,
  STATEMENT_CURRENCIES,
  toCreateStatementInput,
  validateStatementDraft,
  type StatementDraft,
  type StatementDraftError,
} from "./statement-draft.ts";

export interface CreateStatementDialogProps {
  open: boolean;
  customers: Customer[];
  onClose: () => void;
  onCreated: (statement: Statement) => void;
}

export default function CreateStatementDialog({
  open,
  customers,
  onClose,
  onCreated,
}: CreateStatementDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [customerId, setCustomerId] = useState("");
  const [periodStart, setPeriodStart] = useState(() => defaultStatementPeriod().periodStart);
  const [periodEnd, setPeriodEnd] = useState(() => defaultStatementPeriod().periodEnd);
  const [currency, setCurrency] = useState("CNY");
  const [draftError, setDraftError] = useState<StatementDraftError | null>(null);

  const create = useMutation({
    mutationFn: (input: CreateStatementInput) => api.billing.createStatement(input),
    onSuccess: async (statement) => {
      await queryClient.invalidateQueries({ queryKey: ["billing", "statements"] });
      onCreated(statement);
    },
  });

  useEffect(() => {
    if (!open) return;
    const period = defaultStatementPeriod();
    setCustomerId("");
    setPeriodStart(period.periodStart);
    setPeriodEnd(period.periodEnd);
    setCurrency("CNY");
    setDraftError(null);
    create.reset();
  }, [open]);

  function submit(): void {
    const draft: StatementDraft = { customerId, periodStart, periodEnd, currency };
    const error = validateStatementDraft(draft);
    setDraftError(error);
    if (error !== null) return;
    const input = toCreateStatementInput(draft);
    if (input) create.mutate(input);
  }

  const periodOrderError = draftError === "periodOrder";

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!create.isPending) onClose();
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>{t("billing.createStatement")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t("billing.createStatementHint")}
          </Typography>
          <TextField
            select
            required
            label={t("billing.customer")}
            value={customerId}
            onChange={(event) => {
              setCustomerId(event.target.value);
              setDraftError(null);
            }}
            error={draftError === "customerRequired"}
            helperText={
              draftError === "customerRequired" ? t("billing.errors.customerRequired") : undefined
            }
          >
            {customers.map((customer) => (
              <MenuItem key={customer.id} value={customer.id}>
                {customer.name}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              type="date"
              required
              fullWidth
              label={t("billing.periodStart")}
              value={periodStart}
              onChange={(event) => {
                setPeriodStart(event.target.value);
                setDraftError(null);
              }}
              error={draftError === "periodStartInvalid"}
              helperText={
                draftError === "periodStartInvalid" ? t("billing.errors.periodStartInvalid") : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              required
              fullWidth
              label={t("billing.periodEnd")}
              value={periodEnd}
              onChange={(event) => {
                setPeriodEnd(event.target.value);
                setDraftError(null);
              }}
              error={draftError === "periodEndInvalid" || periodOrderError}
              helperText={
                periodOrderError
                  ? t("billing.errors.periodOrder")
                  : draftError === "periodEndInvalid"
                    ? t("billing.errors.periodEndInvalid")
                    : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
          <TextField
            select
            required
            label={t("billing.currency")}
            value={currency}
            onChange={(event) => {
              setCurrency(event.target.value);
              setDraftError(null);
            }}
            error={draftError === "currencyInvalid"}
            helperText={
              draftError === "currencyInvalid" ? t("billing.errors.currencyInvalid") : undefined
            }
          >
            {STATEMENT_CURRENCIES.map((code) => (
              <MenuItem key={code} value={code}>
                {code}
              </MenuItem>
            ))}
          </TextField>
          {create.isError ? <ErrorBlock error={create.error} /> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>
          {t("actions.cancel")}
        </Button>
        <Button variant="contained" onClick={submit} disabled={create.isPending}>
          {t("actions.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
