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
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CreateRateCardInput, Customer, RateCard } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import { validateRateCardDraft, type RateCardDraft, type RateCardDraftError } from "./rate-cards.ts";

export interface CreateRateCardDialogProps {
  open: boolean;
  customers: Customer[];
  onClose: () => void;
  onCreated: (card: RateCard) => void;
}

export default function CreateRateCardDialog({
  open,
  customers,
  onClose,
  onCreated,
}: CreateRateCardDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [effectiveTo, setEffectiveTo] = useState("");
  const [error, setError] = useState<RateCardDraftError | null>(null);

  const create = useMutation({
    mutationFn: (input: CreateRateCardInput) => api.rateCards.create(input),
    onSuccess: async (card) => {
      await queryClient.invalidateQueries({ queryKey: ["rateCards"] });
      onCreated(card);
    },
  });

  useEffect(() => {
    if (!open) return;
    setName("");
    setCustomerId("");
    setEffectiveFrom("");
    setEffectiveTo("");
    setError(null);
    create.reset();
  }, [open]);

  function submit(): void {
    const draft: RateCardDraft = { name, customerId, effectiveFrom, effectiveTo };
    const validation = validateRateCardDraft(draft);
    setError(validation);
    if (validation) return;
    create.mutate({
      name: name.trim(),
      customerId: customerId || null,
      effectiveFrom: effectiveFrom || null,
      effectiveTo: effectiveTo || null,
    });
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("billing.createRateCard")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            required
            label={t("billing.rateCardName")}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            error={error === "nameRequired"}
            helperText={error === "nameRequired" ? t("billing.errors.rateCardName") : undefined}
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <TextField
            select
            label={t("billing.customer")}
            value={customerId}
            onChange={(event) => setCustomerId(event.target.value)}
          >
            <MenuItem value="">{t("billing.allCustomers")}</MenuItem>
            {customers.map((customer) => (
              <MenuItem key={customer.id} value={customer.id}>
                {customer.name}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              type="date"
              fullWidth
              label={t("billing.effectiveFrom")}
              value={effectiveFrom}
              onChange={(event) => {
                setEffectiveFrom(event.target.value);
                setError(null);
              }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              fullWidth
              label={t("billing.effectiveTo")}
              value={effectiveTo}
              onChange={(event) => {
                setEffectiveTo(event.target.value);
                setError(null);
              }}
              error={error === "rangeInvalid"}
              helperText={error === "rangeInvalid" ? t("billing.errors.effectiveRange") : undefined}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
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
