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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { InvoiceDetail } from "@logistics/contracts";
import { formatMoney, formatPeriod, formatTimestamp } from "./format.ts";
import { invoiceTaxAmount } from "./invoice-tax.ts";

const PRINT_ID = "invoice-print";

export interface InvoicePrintDialogProps {
  open: boolean;
  invoice: InvoiceDetail;
  customerName: string;
  onClose: () => void;
}

export default function InvoicePrintDialog({
  open,
  invoice,
  customerName,
  onClose,
}: InvoicePrintDialogProps) {
  const { t, i18n } = useTranslation();

  return (
    <>
      <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
        <DialogTitle>{t("billing.invoicePrint")}</DialogTitle>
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
              <Typography variant="h5">{t("billing.invoicePrint")}</Typography>
              <Typography variant="body2">{invoice.invoiceNo}</Typography>
            </Stack>
            <Divider sx={{ borderColor: "#000", mb: 2 }} />
            <Stack direction="row" spacing={4} flexWrap="wrap" useFlexGap>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("billing.statementNo")}</Typography>
                <Typography variant="body2">{invoice.statementNo}</Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("billing.customer")}</Typography>
                <Typography variant="body2">{customerName}</Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("billing.period")}</Typography>
                <Typography variant="body2">
                  {formatPeriod(invoice.periodStart, invoice.periodEnd)}
                </Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("billing.status")}</Typography>
                <Typography variant="body2">
                  {t(`billing.invoiceStatus.${invoice.status}`)}
                </Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("billing.issuedAt")}</Typography>
                <Typography variant="body2">
                  {formatTimestamp(invoice.issuedAt, i18n.language)}
                </Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption">{t("billing.taxAmount")}</Typography>
                <Typography variant="body2">{formatMoney(invoiceTaxAmount(invoice))}</Typography>
              </Stack>
              {invoice.taxRateName ? (
                <Stack spacing={0.5}>
                  <Typography variant="caption">{t("billing.taxRate")}</Typography>
                  <Typography variant="body2">{invoice.taxRateName}</Typography>
                </Stack>
              ) : null}
            </Stack>
            <Divider sx={{ borderColor: "#000", my: 2 }} />
            <Table size="small" sx={{ "& .MuiTableCell-root": { borderColor: "#000" } }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("billing.waybill")}</TableCell>
                  <TableCell>{t("billing.description")}</TableCell>
                  <TableCell align="right">{t("billing.amount")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invoice.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>{line.waybillNo ?? "-"}</TableCell>
                    <TableCell>{line.description}</TableCell>
                    <TableCell align="right">{formatMoney(line.amount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Divider sx={{ borderColor: "#000", my: 2 }} />
            <Stack direction="row" justifyContent="flex-end" spacing={2}>
              <Typography variant="body2">{t("billing.total")}</Typography>
              <Typography variant="subtitle2">{formatMoney(invoice.totalAmount)}</Typography>
            </Stack>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
          <Button variant="contained" onClick={() => window.print()}>
            {t("billing.print")}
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
