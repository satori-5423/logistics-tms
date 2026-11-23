import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import { isIsoDate, toPercentBp } from "./surcharges.ts";

export interface CreateIndexRateDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function CreateIndexRateDialog({ open, onClose }: CreateIndexRateDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [period, setPeriod] = useState("");
  const [percent, setPercent] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => {
      const percentBp = toPercentBp(percent);
      if (!name.trim() || !isIsoDate(period) || percentBp === null) {
        throw new Error("invalid index rate");
      }
      return api.indexRates.create({ name: name.trim(), period: period.trim(), percentBp });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["indexRates"] });
      onClose();
    },
  });

  useEffect(() => {
    if (!open) return;
    setName("");
    setPeriod("");
    setPercent("");
    setError(null);
    create.reset();
  }, [open]);

  function submit(): void {
    if (!name.trim()) {
      setError("billing.errors.indexName");
      return;
    }
    if (!isIsoDate(period)) {
      setError("billing.errors.indexPeriod");
      return;
    }
    if (toPercentBp(percent) === null) {
      setError("billing.errors.indexPercent");
      return;
    }
    setError(null);
    create.mutate();
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t("billing.createIndexRate")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            required
            label={t("billing.indexName")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <TextField
            required
            type="date"
            label={t("billing.indexPeriod")}
            value={period}
            onChange={(event) => {
              setPeriod(event.target.value);
              setError(null);
            }}
            error={error === "billing.errors.indexPeriod"}
            helperText={
              error === "billing.errors.indexPeriod" ? t("billing.errors.indexPeriod") : undefined
            }
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            required
            type="number"
            label={t("billing.indexPercent")}
            value={percent}
            onChange={(event) => setPercent(event.target.value)}
            slotProps={{ htmlInput: { min: 0, max: 100, step: "0.01" } }}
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
