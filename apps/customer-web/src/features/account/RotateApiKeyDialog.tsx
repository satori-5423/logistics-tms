import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { ErrorBlock } from "../../components.tsx";

export interface RotateApiKeyDialogProps {
  name: string;
  busy: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: () => void;
  /** Render inline instead of a portal; used by server-rendered tests. */
  disablePortal?: boolean;
}

export default function RotateApiKeyDialog({
  name,
  busy,
  error,
  onClose,
  onConfirm,
  disablePortal,
}: RotateApiKeyDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth disablePortal={disablePortal}>
      <DialogTitle>{t("account.confirmRotateTitle")}</DialogTitle>
      <DialogContent>
        <Typography variant="body2">{t("account.confirmRotateBody", { name })}</Typography>
        {error ? (
          <Typography component="div" sx={{ mt: 2 }}>
            <ErrorBlock error={error} />
          </Typography>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("actions.cancel")}
        </Button>
        <Button variant="contained" onClick={onConfirm} disabled={busy}>
          {t("account.rotateApiKey")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
