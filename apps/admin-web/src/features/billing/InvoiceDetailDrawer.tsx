import { useState } from "react";
import CloseIcon from "@mui/icons-material/Close";
import DownloadIcon from "@mui/icons-material/Download";
import {
  Alert,
  Box,
  Button,
  Chip,
  Drawer,
  IconButton,
  Stack,
  Typography,
  Divider,
} from "@mui/material";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Customer, StatementLine } from "@logistics/contracts";
import type { GridColDef } from "@mui/x-data-grid";
import { DataTable, downloadBlob } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { downloadCsv } from "./csv.ts";
import { invoiceCsvFilename, invoicePdfFilename } from "./filename.ts";
import Field from "./Field.tsx";
import { formatMoney, formatPeriod, formatTimestamp } from "./format.ts";
import InvoicePrintDialog from "./InvoicePrintDialog.tsx";
import { invoiceTaxAmount } from "./invoice-tax.ts";

export interface InvoiceDetailDrawerProps {
  invoiceId: string | null;
  customers: Customer[];
  onClose: () => void;
}

export default function InvoiceDetailDrawer({
  invoiceId,
  customers,
  onClose,
}: InvoiceDetailDrawerProps) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const [printOpen, setPrintOpen] = useState(false);

  const invoiceQuery = useQuery({
    queryKey: ["billing", "invoice", invoiceId],
    queryFn: () => api.billing.getInvoice(invoiceId!),
    enabled: invoiceId !== null,
  });
  const invoice = invoiceQuery.data;
  const customerName =
    customers.find((customer) => customer.id === invoice?.customerId)?.name ??
    invoice?.customerId ??
    "";

  const exportInvoice = useMutation({
    mutationFn: async () => {
      if (!invoice) throw new Error("invoice not loaded");
      return { invoiceNo: invoice.invoiceNo, csv: await api.billing.exportInvoiceCsv(invoice.id) };
    },
    onSuccess: ({ invoiceNo, csv }) => downloadCsv(invoiceCsvFilename(invoiceNo), csv),
  });

  const downloadPdf = useMutation({
    mutationFn: async () => {
      if (!invoice) throw new Error("invoice not loaded");
      return {
        invoiceNo: invoice.invoiceNo,
        blob: await api.billing.downloadInvoicePdf(invoice.id),
      };
    },
    onSuccess: ({ invoiceNo, blob }) => downloadBlob(invoicePdfFilename(invoiceNo), blob),
  });

  const lineColumns: GridColDef<StatementLine>[] = [
    { field: "orderId", headerName: t("billing.orderId"), width: 290 },
    { field: "waybillNo", headerName: t("billing.waybill"), width: 160 },
    { field: "description", headerName: t("billing.description"), flex: 1, minWidth: 180 },
    {
      field: "amount",
      headerName: t("billing.amount"),
      width: 140,
      valueGetter: (_value, row) => formatMoney(row.amount),
    },
    {
      field: "chargeCreatedAt",
      headerName: t("billing.chargeCreatedAt"),
      width: 190,
      valueGetter: (_value, row) => formatTimestamp(row.chargeCreatedAt, i18n.language),
    },
  ];

  return (
    <>
      <Drawer
        anchor="right"
        open={invoiceId !== null}
        onClose={onClose}
        ModalProps={{ sx: { zIndex: (theme) => theme.zIndex.drawer + 3 } }}
      >
        <Box sx={{ width: { xs: "100vw", sm: 720 }, p: 3 }}>
        {invoiceQuery.isLoading ? (
          <LoadingBlock />
        ) : invoiceQuery.isError ? (
          <ErrorBlock error={invoiceQuery.error} />
        ) : invoice ? (
          <>
            <Stack direction="row" alignItems="flex-start" spacing={1}>
              <Box sx={{ flexGrow: 1 }}>
                <Typography variant="h6">{t("billing.invoiceDetail")}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {invoice.invoiceNo}
                </Typography>
              </Box>
              <Button
                size="small"
                variant="outlined"
                onClick={(event) => {
                  event.stopPropagation();
                  setPrintOpen(true);
                }}
              >
                {t("billing.print")}
              </Button>
              <IconButton aria-label={t("billing.close")} onClick={onClose} size="small">
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>

            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
              <Field label={t("billing.customer")}>
                <Typography variant="body2">{customerName}</Typography>
              </Field>
              <Field label={t("billing.period")}>
                <Typography variant="body2">
                  {formatPeriod(invoice.periodStart, invoice.periodEnd)}
                </Typography>
              </Field>
              <Field label={t("billing.status")}>
                <Box>
                  <Chip
                    size="small"
                    variant="outlined"
                    color="success"
                    label={t(`billing.invoiceStatus.${invoice.status}`)}
                  />
                </Box>
              </Field>
              <Field label={t("billing.total")}>
                <Typography variant="body2">{formatMoney(invoice.totalAmount)}</Typography>
              </Field>
              <Field label={t("billing.taxAmount")}>
                <Typography variant="body2">{formatMoney(invoiceTaxAmount(invoice))}</Typography>
              </Field>
              {invoice.taxRateName ? (
                <Field label={t("billing.taxRate")}>
                  <Typography variant="body2">{invoice.taxRateName}</Typography>
                </Field>
              ) : null}
              <Field label={t("billing.issuedAt")}>
                <Typography variant="body2">
                  {formatTimestamp(invoice.issuedAt, i18n.language)}
                </Typography>
              </Field>
            </Stack>

            <Divider sx={{ my: 2.5 }} />

            <Typography variant="subtitle2" gutterBottom>
              {t("billing.lines")}
            </Typography>
            <DataTable rows={invoice.lines} columns={lineColumns} height={320} />

            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
              <Button
                variant="outlined"
                startIcon={<DownloadIcon />}
                onClick={() => exportInvoice.mutate()}
                disabled={exportInvoice.isPending}
              >
                {t("billing.exportCsv")}
              </Button>
              <Button
                variant="outlined"
                startIcon={<DownloadIcon />}
                onClick={() => downloadPdf.mutate()}
                disabled={downloadPdf.isPending}
              >
                {t("billing.downloadPdf")}
              </Button>
            </Stack>
            {exportInvoice.isError ? <ErrorBlock error={exportInvoice.error} /> : null}
            {downloadPdf.isError ? (
              <Alert severity="error" sx={{ mt: 1.5 }}>
                {t("billing.downloadPdfFailed")}
              </Alert>
            ) : null}
          </>
        ) : null}
        </Box>
      </Drawer>
      {invoice ? (
        <InvoicePrintDialog
          open={printOpen}
          invoice={invoice}
          customerName={customerName}
          onClose={() => setPrintOpen(false)}
        />
      ) : null}
    </>
  );
}
