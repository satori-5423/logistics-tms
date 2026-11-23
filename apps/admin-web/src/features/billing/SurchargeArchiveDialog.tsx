import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";

export interface SurchargeArchiveDialogProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export default function SurchargeArchiveDialog({
  open,
  busy,
  onClose,
  onConfirm,
}: SurchargeArchiveDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t("billing.archiveConfirmTitle")}</DialogTitle>
      <DialogContent>
        <Typography variant="body2">{t("billing.archiveConfirmBody")}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("actions.cancel")}
        </Button>
        <Button variant="contained" color="warning" onClick={onConfirm} disabled={busy}>
          {t("billing.archive")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
