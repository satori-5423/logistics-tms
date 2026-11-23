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
import type { Customer } from "@logistics/contracts";
import type { CreateSurchargeRuleInput, IndexRate, SurchargeKind } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import { toMinorUnits } from "./rate-cards.ts";
import { hasSurchargeNote, isValidSurchargePeriod, toPercentBp } from "./surcharges.ts";

const CURRENCIES = ["CNY", "USD", "EUR", "JPY"] as const;

export interface CreateSurchargeDialogProps {
  open: boolean;
  customers: Customer[];
  indexRates: IndexRate[];
  onClose: () => void;
}

export default function CreateSurchargeDialog({
  open,
  customers,
  indexRates,
  onClose,
}: CreateSurchargeDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<SurchargeKind>("FIXED");
  const [customerId, setCustomerId] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("CNY");
  const [percentMode, setPercentMode] = useState<"DIRECT" | "INDEX">("DIRECT");
  const [percent, setPercent] = useState("");
  const [indexName, setIndexName] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validTo, setValidTo] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (input: CreateSurchargeRuleInput) => api.surcharges.create(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["surcharges"] });
      onClose();
    },
  });

  useEffect(() => {
    if (!open) return;
    setKind("FIXED");
    setCustomerId("");
    setOrigin("");
    setDestination("");
    setAmount("");
    setCurrency("CNY");
    setPercentMode("DIRECT");
    setPercent("");
    setIndexName("");
    setValidFrom("");
    setValidTo("");
    setNote("");
    setError(null);
    create.reset();
  }, [open]);

  function submit(): void {
    if (!hasSurchargeNote(note)) {
      setError("billing.errors.surchargeNote");
      return;
    }
    if (!isValidSurchargePeriod(validFrom, validTo)) {
      setError("billing.errors.surchargeDates");
      return;
    }
    const input: CreateSurchargeRuleInput = {
      customerId: customerId || null,
      originCity: origin.trim() || null,
      destinationCity: destination.trim() || null,
      kind,
      validFrom: validFrom || null,
      validTo: validTo || null,
      note: note.trim(),
    };
    if (kind === "FIXED") {
      const minor = toMinorUnits(amount, currency);
      if (minor === null) {
        setError("billing.errors.surchargeAmount");
        return;
      }
      input.amount = { amount: minor, currency };
    } else if (percentMode === "DIRECT") {
      const bp = toPercentBp(percent);
      if (bp === null) {
        setError("billing.errors.surchargePercent");
        return;
      }
      input.percentBp = bp;
    } else {
      if (!indexName) {
        setError("billing.errors.surchargeIndex");
        return;
      }
      input.indexName = indexName;
    }
    setError(null);
    create.mutate(input);
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("billing.createSurcharge")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            select
            label={t("billing.surchargeKindLabel")}
            value={kind}
            onChange={(event) => setKind(event.target.value as SurchargeKind)}
          >
            <MenuItem value="FIXED">{t("billing.surchargeKind.FIXED")}</MenuItem>
            <MenuItem value="PERCENT">{t("billing.surchargeKind.PERCENT")}</MenuItem>
          </TextField>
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
            <TextField fullWidth label={t("billing.origin")} value={origin} onChange={(event) => setOrigin(event.target.value)} />
            <TextField
              fullWidth
              label={t("billing.destination")}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            />
          </Stack>
          {kind === "FIXED" ? (
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                required
                type="number"
                fullWidth
                label={t("billing.surchargeAmount")}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
              />
              <TextField select label={t("billing.currency")} value={currency} onChange={(event) => setCurrency(event.target.value)} sx={{ minWidth: 130 }}>
                {CURRENCIES.map((code) => (
                  <MenuItem key={code} value={code}>
                    {code}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          ) : (
            <Stack spacing={1.5}>
              <TextField
                select
                label={t("billing.surchargePercentModeLabel")}
                value={percentMode}
                onChange={(event) => setPercentMode(event.target.value as "DIRECT" | "INDEX")}
              >
                <MenuItem value="DIRECT">{t("billing.surchargePercentMode.DIRECT")}</MenuItem>
                <MenuItem value="INDEX">{t("billing.surchargePercentMode.INDEX")}</MenuItem>
              </TextField>
              {percentMode === "DIRECT" ? (
                <TextField
                  required
                  type="number"
                  label={t("billing.surchargePercent")}
                  value={percent}
                  onChange={(event) => setPercent(event.target.value)}
                  slotProps={{ htmlInput: { min: 0, max: 100, step: "0.01" } }}
                />
              ) : (
                <TextField
                  select
                  required
                  label={t("billing.indexName")}
                  value={indexName}
                  onChange={(event) => setIndexName(event.target.value)}
                >
                  {indexRates.map((rate) => (
                    <MenuItem key={rate.id} value={rate.name}>
                      {rate.name} ({rate.period})
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </Stack>
          )}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              type="date"
              fullWidth
              label={t("billing.effectiveFrom")}
              value={validFrom}
              onChange={(event) => setValidFrom(event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              fullWidth
              label={t("billing.effectiveTo")}
              value={validTo}
              onChange={(event) => setValidTo(event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
          <TextField
            required
            multiline
            minRows={2}
            label={t("billing.surchargeNote")}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setError(null);
            }}
            error={error === "billing.errors.surchargeNote"}
            helperText={error === "billing.errors.surchargeNote" ? t(error) : undefined}
          />
          {error ? (
            <Typography variant="caption" color="error">
              {t(error)}
            </Typography>
          ) : null}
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
