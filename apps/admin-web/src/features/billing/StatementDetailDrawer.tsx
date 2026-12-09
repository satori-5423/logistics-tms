import { useState } from "react";
import CloseIcon from "@mui/icons-material/Close";
import DownloadIcon from "@mui/icons-material/Download";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Customer, StatementLine } from "@logistics/contracts";
import type { GridColDef } from "@mui/x-data-grid";
import { DataTable } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { downloadCsv } from "./csv.ts";
import { invoiceCsvFilename, statementCsvFilename } from "./filename.ts";
import Field from "./Field.tsx";
import { formatMoney, formatPeriod, formatTimestamp } from "./format.ts";
import StatementStatusChip from "./StatementStatusChip.tsx";

export interface StatementDetailDrawerProps {
  statementId: string | null;
  customers: Customer[];
  onClose: () => void;
}

type Notice = "locked" | "invoiced" | null;

export default function StatementDetailDrawer({
  statementId,
  customers,
  onClose,
}: StatementDetailDrawerProps) {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "billing:write");
  const [confirmLock, setConfirmLock] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const statementQuery = useQuery({
    queryKey: ["billing", "statement", statementId],
    queryFn: () => api.billing.getStatement(statementId!),
    enabled: statementId !== null,
  });
  const invoicesQuery = useQuery({
    queryKey: ["billing", "invoices"],
    queryFn: () => api.billing.listInvoices(),
    enabled: statementId !== null,
  });

  const statement = statementQuery.data;
  const invoice = invoicesQuery.data?.items.find((item) => item.statementId === statementId);
  const customerName =
    customers.find((customer) => customer.id === statement?.customerId)?.name ??
    statement?.customerId ??
    "";

  const lock = useMutation({
    mutationFn: () => api.billing.lockStatement(statementId!),
    onSuccess: async () => {
      setConfirmLock(false);
      setNotice("locked");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["billing", "statement", statementId] }),
        queryClient.invalidateQueries({ queryKey: ["billing", "statements"] }),
      ]);
    },
  });

  const issueInvoice = useMutation({
    mutationFn: () => api.billing.createInvoice({ statementId: statementId! }),
    onSuccess: async () => {
      setNotice("invoiced");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["billing", "invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["billing", "statements"] }),
      ]);
    },
  });

  const exportStatement = useMutation({
    mutationFn: async () => {
      if (!statement) throw new Error("statement not loaded");
      return { statementNo: statement.statementNo, csv: await api.billing.exportStatementCsv(statement.id) };
    },
    onSuccess: ({ statementNo, csv }) =>
      downloadCsv(statementCsvFilename(statementNo), csv),
  });

  const exportInvoice = useMutation({
    mutationFn: async () => {
      if (!invoice) throw new Error("invoice not loaded");
      return { invoiceNo: invoice.invoiceNo, csv: await api.billing.exportInvoiceCsv(invoice.id) };
    },
    onSuccess: ({ invoiceNo, csv }) => downloadCsv(invoiceCsvFilename(invoiceNo), csv),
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
      <Drawer anchor="right" open={statementId !== null} onClose={onClose}>
        <Box sx={{ width: { xs: "100vw", sm: 760 }, p: 3 }}>
          {statementQuery.isLoading ? (
            <LoadingBlock />
          ) : statementQuery.isError ? (
            <ErrorBlock error={statementQuery.error} />
          ) : statement ? (
            <>
              <Stack direction="row" alignItems="flex-start" spacing={1}>
                <Box sx={{ flexGrow: 1 }}>
                  <Typography variant="h6">{t("billing.statementDetail")}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {formatPeriod(statement.periodStart, statement.periodEnd)}
                  </Typography>
                </Box>
                <IconButton aria-label={t("billing.close")} onClick={onClose} size="small">
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>

              <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
                <Field label={t("billing.customer")}>
                  <Typography variant="body2">{customerName}</Typography>
                </Field>
                <Field label={t("billing.status")}>
                  <Box>
                    <StatementStatusChip status={statement.status} />
                  </Box>
                </Field>
                <Field label={t("billing.total")}>
                  <Typography variant="body2">{formatMoney(statement.totalAmount)}</Typography>
                </Field>
                <Field label={t("billing.chargeCount")}>
                  <Typography variant="body2">{statement.chargeCount}</Typography>
                </Field>
                <Field label={t("billing.createdAt")}>
                  <Typography variant="body2">
                    {formatTimestamp(statement.createdAt, i18n.language)}
                  </Typography>
                </Field>
                {statement.lockedAt ? (
                  <Field label={t("billing.lockedAt")}>
                    <Typography variant="body2">
                      {formatTimestamp(statement.lockedAt, i18n.language)}
                    </Typography>
                  </Field>
                ) : null}
              </Stack>

              <Divider sx={{ my: 2.5 }} />

              <Typography variant="subtitle2" gutterBottom>
                {t("billing.lines")}
              </Typography>
              <DataTable rows={statement.lines} columns={lineColumns} height={320} />

              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
                <Button
                  variant="outlined"
                  startIcon={<DownloadIcon />}
                  onClick={() => exportStatement.mutate()}
                  disabled={exportStatement.isPending}
                >
                  {t("billing.exportCsv")}
                </Button>
                {statement.status === "DRAFT" && canWrite ? (
                  <Button color="warning" variant="contained" onClick={() => setConfirmLock(true)}>
                    {t("billing.lockStatement")}
                  </Button>
                ) : null}
                {statement.status === "LOCKED" && canWrite && !invoice && !invoicesQuery.isLoading ? (
                  <Button
                    variant="contained"
                    onClick={() => issueInvoice.mutate()}
                    disabled={issueInvoice.isPending}
                  >
                    {t("billing.issueInvoice")}
                  </Button>
                ) : null}
              </Stack>

              {notice ? (
                <Alert severity="success" sx={{ mt: 2 }}>
                  {t(notice === "locked" ? "billing.lockedNotice" : "billing.invoiceIssuedNotice")}
                </Alert>
              ) : null}
              {lock.isError ? <ErrorBlock error={lock.error} /> : null}
              {issueInvoice.isError ? <ErrorBlock error={issueInvoice.error} /> : null}
              {exportStatement.isError ? <ErrorBlock error={exportStatement.error} /> : null}
              {invoicesQuery.isError ? <ErrorBlock error={invoicesQuery.error} /> : null}

              {invoice ? (
                <Box sx={{ mt: 2, p: 2, border: 1, borderColor: "divider", borderRadius: 1 }}>
                  <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
                    <Field label={t("billing.invoiceNo")}>
                      <Typography variant="body2">{invoice.invoiceNo}</Typography>
                    </Field>
                    <Field label={t("billing.issuedAt")}>
                      <Typography variant="body2">
                        {formatTimestamp(invoice.issuedAt, i18n.language)}
                      </Typography>
                    </Field>
                  </Stack>
                  <Button
                    size="small"
                    startIcon={<DownloadIcon />}
                    sx={{ mt: 1.5 }}
                    onClick={() => exportInvoice.mutate()}
                    disabled={exportInvoice.isPending}
                  >
                    {t("billing.exportCsv")}
                  </Button>
                  {exportInvoice.isError ? <ErrorBlock error={exportInvoice.error} /> : null}
                </Box>
              ) : null}
            </>
          ) : null}
        </Box>
      </Drawer>

      <Dialog open={confirmLock} onClose={() => setConfirmLock(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t("billing.lockConfirmTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t("billing.lockConfirmBody")}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmLock(false)} disabled={lock.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => lock.mutate()}
            disabled={lock.isPending}
          >
            {t("billing.lockConfirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
