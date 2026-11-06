import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, GlobalStyles, Stack, Typography, Alert } from "@mui/material";
import { useTranslation } from "react-i18next";
import { barcodeDialogZIndex, tryEncodeCode128 } from "./barcode.ts";
import BarcodeSvg from "./BarcodeSvg.tsx";

const PRINT_ID = "code128-print";

export interface BarcodeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** First line above the barcode, for example an item name or order reference. */
  heading: string;
  /** Label for the human readable value, for example "SKU" or "Waybill". */
  label: string;
  /** Text encoded into the barcode and printed below it. */
  value: string;
}

/** Shows a printable Code 128 barcode for any printable-ASCII value. */
export default function BarcodeDialog({ open, onClose, title, heading, label, value }: BarcodeDialogProps) {
  const { t } = useTranslation();
  const modules = open ? tryEncodeCode128(value) : null;
  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        fullWidth
        maxWidth="sm"
        slotProps={{
          root: { sx: { zIndex: (theme) => barcodeDialogZIndex(theme.zIndex) } },
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {modules ? (
              <Box id={PRINT_ID} sx={{ p: 2, bgcolor: "#fff", color: "#000", textAlign: "center" }}>
                <Typography variant="h6">{heading}</Typography>
                <Typography variant="body2">
                  {label}: {value}
                </Typography>
                <Box sx={{ my: 2 }}>
                  <BarcodeSvg modules={modules} />
                </Box>
                <Typography variant="body2" sx={{ letterSpacing: 2 }}>
                  {value}
                </Typography>
              </Box>
            ) : (
              <Alert severity="warning">{t("mdm.barcode.unsupported")}</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
          <Button variant="contained" disabled={!modules} onClick={() => window.print()}>
            {t("mdm.barcode.print")}
          </Button>
        </DialogActions>
      </Dialog>

      {modules ? (
        <GlobalStyles
          styles={{
            "@media print": {
              "body *": { visibility: "hidden" },
              [`#${PRINT_ID}, #${PRINT_ID} *`]: { visibility: "visible" },
              [`#${PRINT_ID}`]: { position: "absolute", left: 0, top: 0, width: "100%" },
            },
          }}
        />
      ) : null}
    </>
  );
}
