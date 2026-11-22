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
import { useTranslation } from "react-i18next";
import ApiErrorAlert from "./ApiErrorAlert.tsx";
import { isRejectReasonValid, MAX_REJECT_REASON } from "./lib.ts";

export interface RejectTarget {
  id: string;
  reference: string;
}

export interface RejectOrderDialogProps {
  target: RejectTarget | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

/** Rejecting a pending order sends it back to DRAFT with an optional note. */
export default function RejectOrderDialog({
  target,
  pending,
  error,
  onClose,
  onConfirm,
}: RejectOrderDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (target) setReason("");
  }, [target?.id]);

  const invalid = !isRejectReasonValid(reason);

  return (
    <Dialog open={target !== null} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("orders.rejectTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography>
            {target ? t("orders.rejectBody", { reference: target.reference }) : null}
          </Typography>
          <TextField
            label={t("orders.rejectReason")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            multiline
            minRows={3}
            error={invalid}
            helperText={
              invalid
                ? t("orders.rejectReasonTooLong", { max: MAX_REJECT_REASON })
                : t("orders.rejectReasonHint", { max: MAX_REJECT_REASON })
            }
            slotProps={{ htmlInput: { maxLength: MAX_REJECT_REASON } }}
            fullWidth
          />
          {error ? <ApiErrorAlert error={error} /> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("actions.cancel")}</Button>
        <Button
          color="error"
          variant="contained"
          disabled={pending || invalid}
          onClick={() => onConfirm(reason)}
        >
          {t("orders.rejectSubmit")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
