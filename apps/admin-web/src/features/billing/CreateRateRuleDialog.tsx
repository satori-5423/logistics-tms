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
import { RateBasisSchema, type RateBasis } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import { toMinorUnits } from "./rate-cards.ts";

const RATE_CURRENCIES = ["CNY", "USD", "EUR", "JPY"] as const;

export interface CreateRateRuleDialogProps {
  open: boolean;
  rateCardId: string;
  onClose: () => void;
}

export default function CreateRateRuleDialog({
  open,
  rateCardId,
  onClose,
}: CreateRateRuleDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [basis, setBasis] = useState<RateBasis>("WEIGHT");
  const [unitPrice, setUnitPrice] = useState("");
  const [minimumCharge, setMinimumCharge] = useState("0");
  const [currency, setCurrency] = useState("CNY");
  const [priority, setPriority] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => {
      const unit = toMinorUnits(unitPrice, currency);
      const minimum = toMinorUnits(minimumCharge, currency);
      if (!name.trim() || unit === null || minimum === null) {
        throw new Error("invalid rate rule");
      }
      return api.rateCards.createRule({
        rateCardId,
        name: name.trim(),
        originCity: origin.trim() || null,
        destinationCity: destination.trim() || null,
        basis,
        unitPrice: { amount: unit, currency },
        minimumCharge: { amount: minimum, currency },
        priority: Number(priority) || 0,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["rateCards", rateCardId, "rules"] });
      onClose();
    },
  });

  useEffect(() => {
    if (!open) return;
    setName("");
    setOrigin("");
    setDestination("");
    setBasis("WEIGHT");
    setUnitPrice("");
    setMinimumCharge("0");
    setCurrency("CNY");
    setPriority("0");
    setError(null);
    create.reset();
  }, [open]);

  function submit(): void {
    if (!name.trim()) {
      setError(t("billing.errors.ruleName"));
      return;
    }
    if (toMinorUnits(unitPrice, currency) === null || toMinorUnits(minimumCharge, currency) === null) {
      setError(t("billing.errors.rulePrice"));
      return;
    }
    setError(null);
    create.mutate();
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("billing.createRateRule")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            required
            label={t("billing.ruleName")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              fullWidth
              label={t("billing.origin")}
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
            />
            <TextField
              fullWidth
              label={t("billing.destination")}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            />
          </Stack>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              select
              fullWidth
              label={t("billing.rateBasisLabel")}
              value={basis}
              onChange={(event) => setBasis(event.target.value as RateBasis)}
            >
              {RateBasisSchema.options.map((option) => (
                <MenuItem key={option} value={option}>
                  {t(`billing.rateBasis.${option}`)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("billing.currency")}
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
              sx={{ minWidth: 130 }}
            >
              {RATE_CURRENCIES.map((code) => (
                <MenuItem key={code} value={code}>
                  {code}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              required
              type="number"
              fullWidth
              label={t("billing.unitPrice")}
              value={unitPrice}
              onChange={(event) => setUnitPrice(event.target.value)}
              slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
            />
            <TextField
              required
              type="number"
              fullWidth
              label={t("billing.minimumCharge")}
              value={minimumCharge}
              onChange={(event) => setMinimumCharge(event.target.value)}
              slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
            />
          </Stack>
          <TextField
            type="number"
            label={t("billing.priority")}
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            slotProps={{ htmlInput: { min: 0, max: 1000, step: 1 } }}
          />
          {error ? <ErrorBlock error={new Error(error)} /> : null}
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
