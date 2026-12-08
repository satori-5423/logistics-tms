import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import ApiErrorAlert from "./ApiErrorAlert.tsx";

export interface CancelTarget {
  id: string;
  reference: string;
}

export interface CancelOrderDialogProps {
  target: CancelTarget | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * Cancelling an order cannot be undone, so single-row cancels ask for the same
 * confirmation the batch cancel already had.
 */
export default function CancelOrderDialog({ target, pending, error, onClose, onConfirm }: CancelOrderDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog open={target !== null} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t("orders.cancelConfirmTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography>
            {target ? t("orders.cancelConfirmBody", { reference: target.reference }) : null}
          </Typography>
          {error ? <ApiErrorAlert error={error} /> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("actions.cancel")}</Button>
        <Button color="error" variant="contained" disabled={pending} onClick={onConfirm}>
          {t("orders.cancelConfirmAction")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
