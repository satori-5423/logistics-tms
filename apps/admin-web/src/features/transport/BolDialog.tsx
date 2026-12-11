import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  GlobalStyles,
  Stack,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Waybill } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";

const PRINT_ID = "bol-print";

function SignatureLine({ label }: { label: string }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ flex: 1, minWidth: 180 }}>
      <Box sx={{ borderTop: 1, borderColor: "#000", mt: 6 }} />
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {label}
      </Typography>
      <Typography variant="body2">
        {t("transport.bolSignatureDate")}: __________________
      </Typography>
    </Box>
  );
}

export interface BolDialogProps {
  open: boolean;
  waybill: Waybill;
  onClose: () => void;
}

export default function BolDialog({ open, waybill, onClose }: BolDialogProps) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const order = useQuery({
    queryKey: ["orders", waybill.orderId],
    queryFn: () => api.orders.get(waybill.orderId),
    enabled: open,
  });
  const notAvailable = t("transport.notAvailable");
  const orderReference = order.data?.reference ?? notAvailable;
  const customerName = order.data?.customerName ?? notAvailable;
  const estimated = waybill.estimatedDelivery ?? notAvailable;

  return (
    <>
      <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
        <DialogTitle>{t("transport.bolTitle")}</DialogTitle>
        <DialogContent>
          <Box
            id={PRINT_ID}
            sx={{
              p: 3,
              bgcolor: "#fff",
              color: "#000",
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
            }}
          >
            <Stack spacing={0.5} alignItems="center" sx={{ mb: 2 }}>
              <Typography variant="h5">{t("transport.bolTitle")}</Typography>
              <Typography variant="body2">{t("transport.bolSubtitle")}</Typography>
            </Stack>
            <Divider sx={{ borderColor: "#000", mb: 2 }} />
            <Stack direction="row" spacing={4} flexWrap="wrap" useFlexGap>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("transport.waybillNo")}</Typography>
                <Typography variant="body2">{waybill.waybillNo}</Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("transport.bolOrder")}</Typography>
                <Typography variant="body2">{orderReference}</Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("transport.bolCustomer")}</Typography>
                <Typography variant="body2">{customerName}</Typography>
              </Stack>
            </Stack>
            <Divider sx={{ borderColor: "#000", my: 2 }} />
            <Stack direction="row" spacing={4} flexWrap="wrap" useFlexGap>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("transport.carrier")}</Typography>
                <Typography variant="body2">{waybill.carrierName}</Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("transport.route")}</Typography>
                <Typography variant="body2">
                  {t("transport.routeValue", {
                    origin: waybill.originCity,
                    destination: waybill.destinationCity,
                  })}
                </Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("transport.estimated")}</Typography>
                <Typography variant="body2">{estimated}</Typography>
              </Stack>
            </Stack>
            <Divider sx={{ borderColor: "#000", my: 2 }} />
            <Typography variant="body2" sx={{ mb: 1 }}>
              {t("transport.bolSignatureHint")}
            </Typography>
            <Stack direction="row" spacing={4} flexWrap="wrap" useFlexGap>
              <SignatureLine label={t("transport.bolShipper")} />
              <SignatureLine label={t("transport.bolCarrier")} />
              <SignatureLine label={t("transport.bolConsignee")} />
            </Stack>
            <Typography variant="caption" sx={{ display: "block", mt: 3 }}>
              {t("transport.bolIssuedAt")}: {new Date().toLocaleString(i18n.language)}
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
          <Button variant="contained" onClick={() => window.print()}>
            {t("transport.bolPrint")}
          </Button>
        </DialogActions>
      </Dialog>

      {open ? (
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
