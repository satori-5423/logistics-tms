import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Order } from "@logistics/contracts";
import ApiErrorAlert from "./ApiErrorAlert.tsx";
import { validateSplit, type SplitLineInput } from "./lib.ts";

export interface SplitOrderDialogProps {
  order: Order | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: (lines: SplitLineInput[]) => void;
}

/**
 * Partial fulfillment: moves quantities from the selected order into a new
 * CREATED order while the original keeps the rest.
 */
export default function SplitOrderDialog({
  order,
  pending,
  error,
  onClose,
  onConfirm,
}: SplitOrderDialogProps) {
  const { t } = useTranslation();
  const [quantities, setQuantities] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!order) return;
    setQuantities(Object.fromEntries(order.lines.map((line) => [line.id, "0"])));
  }, [order?.id]);

  const validation = order ? validateSplit(order, quantities) : null;
  const reason = validation && !validation.ok ? validation.reason : null;

  return (
    <Dialog open={order !== null} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("orders.splitTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t("orders.splitHint")}
          </Typography>
          {order
            ? order.lines.map((line, index) => (
                <Stack key={line.id} spacing={1}>
                  {index > 0 ? <Divider /> : null}
                  <Stack
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    alignItems={{ xs: "stretch", sm: "center" }}
                    justifyContent="space-between"
                  >
                    <Stack>
                      <Typography variant="body2">{line.itemName}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("orders.splitAvailable", { quantity: line.quantity })}
                      </Typography>
                    </Stack>
                    <TextField
                      size="small"
                      type="number"
                      label={t("orders.splitMove")}
                      value={quantities[line.id] ?? "0"}
                      onChange={(event) =>
                        setQuantities((current) => ({ ...current, [line.id]: event.target.value }))
                      }
                      error={reason === "invalid"}
                      slotProps={{ htmlInput: { min: 0, max: line.quantity, step: 1 } }}
                      sx={{ width: { xs: "100%", sm: 150 } }}
                    />
                  </Stack>
                </Stack>
              ))
            : null}
          {reason === "empty" ? (
            <Typography variant="body2" color="text.secondary">
              {t("orders.splitEmpty")}
            </Typography>
          ) : null}
          {reason === "invalid" ? <Alert severity="warning">{t("orders.splitInvalid")}</Alert> : null}
          {reason === "noRemaining" ? (
            <Alert severity="warning">{t("orders.splitNoRemaining")}</Alert>
          ) : null}
          {error ? <ApiErrorAlert error={error} /> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pending}>
          {t("actions.cancel")}
        </Button>
        <Button
          variant="contained"
          disabled={!validation?.ok || pending}
          onClick={() => {
            if (validation?.ok) onConfirm(validation.lines);
          }}
        >
          {t("orders.splitSubmit")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
