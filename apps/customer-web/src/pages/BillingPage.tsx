import { useState, type ReactNode } from "react";
import { Alert, Box, Card, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import VisibilityIcon from "@mui/icons-material/Visibility";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Charge, Invoice, InvoiceDetail, Statement, StatementDetail } from "@logistics/contracts";
import { formatDateTime, formatMoney } from "@logistics/i18n";
import { DataTable, EmptyState, Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import BillingDetailDialog from "../features/billing/DetailDialog.tsx";
import { downloadCsv } from "../features/billing/download.ts";
import { isForbiddenError } from "../features/billing/errors.ts";
import { invoiceFileName, periodLabel, statementFileName } from "../features/billing/labels.ts";

type DocumentKind = "invoice" | "statement";

interface DetailState {
  kind: DocumentKind;
  id: string;
  title: string;
  fileName: string;
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <Stack spacing={1}>
      <Box>
        <Typography variant="subtitle1">{title}</Typography>
        <Typography variant="body2" color="text.secondary">
          {hint}
        </Typography>
      </Box>
      {children}
    </Stack>
  );
}

function QueryError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return isForbiddenError(error) ? (
    <Alert severity="info">{t("billing.notAvailable")}</Alert>
  ) : (
    <ErrorBlock error={error} />
  );
}

export default function BillingPage() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const bound = Boolean(principal?.customerId);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);

  const charges = useQuery({
    queryKey: ["my-charges"],
    queryFn: () => api.charges.list(),
    enabled: bound,
  });
  const invoices = useQuery({
    queryKey: ["my-invoices"],
    queryFn: () => api.billing.listInvoices(),
    enabled: bound,
  });
  const statements = useQuery({
    queryKey: ["my-statements"],
    queryFn: () => api.billing.listStatements(),
    enabled: bound,
  });
  const detailQuery = useQuery({
    queryKey: ["my-billing-detail", detail?.kind ?? "none", detail?.id ?? ""],
    queryFn: async (): Promise<InvoiceDetail | StatementDetail> =>
      detail!.kind === "invoice" ? api.billing.getInvoice(detail!.id) : api.billing.getStatement(detail!.id),
    enabled: detail !== null,
  });

  async function handleDownload(kind: DocumentKind, id: string, fileName: string) {
    setDownloadError(null);
    setDownloadingId(id);
    try {
      const csv =
        kind === "invoice" ? await api.billing.exportInvoiceCsv(id) : await api.billing.exportStatementCsv(id);
      downloadCsv(fileName, csv);
    } catch (error) {
      setDownloadError(error);
    } finally {
      setDownloadingId(null);
    }
  }

  function openInvoice(invoice: Invoice) {
    setDetail({
      kind: "invoice",
      id: invoice.id,
      title: t("billing.invoiceDetailTitle", { number: invoice.invoiceNo }),
      fileName: invoiceFileName(invoice),
    });
  }

  function openStatement(statement: Statement) {
    setDetail({
      kind: "statement",
      id: statement.id,
      title: t("billing.statementDetailTitle", {
        period: periodLabel(statement.periodStart, statement.periodEnd, i18n.language),
      }),
      fileName: statementFileName(statement),
    });
  }

  const invoiceColumns: GridColDef<Invoice>[] = [
    { field: "invoiceNo", headerName: t("billing.invoiceNo"), width: 180 },
    { field: "statementNo", headerName: t("billing.statementNo"), width: 180 },
    {
      field: "period",
      headerName: t("billing.period"),
      width: 240,
      valueGetter: (_value, row) => periodLabel(row.periodStart, row.periodEnd, i18n.language),
    },
    {
      field: "totalAmount",
      headerName: t("billing.total"),
      width: 140,
      valueGetter: (_value, row) => formatMoney(row.totalAmount, { locale: i18n.language }),
    },
    {
      field: "status",
      headerName: t("billing.status"),
      width: 120,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    {
      field: "actions",
      headerName: "",
      width: 110,
      sortable: false,
      filterable: false,
      disableColumnMenu: true,
      renderCell: (params) => (
        <Stack direction="row" spacing={0.5}>
          <Tooltip title={t("billing.viewDetail")}>
            <IconButton
              size="small"
              aria-label={t("billing.viewDetail")}
              onClick={(event) => {
                event.stopPropagation();
                openInvoice(params.row);
              }}
            >
              <VisibilityIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("billing.downloadCsv")}>
            <span>
              <IconButton
                size="small"
                aria-label={t("billing.downloadCsv")}
                disabled={downloadingId === params.row.id}
                onClick={(event) => {
                  event.stopPropagation();
                  void handleDownload("invoice", params.row.id, invoiceFileName(params.row));
                }}
              >
                <DownloadIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      ),
    },
  ];

  const statementColumns: GridColDef<Statement>[] = [
    { field: "statementNo", headerName: t("billing.statementNo"), width: 180 },
    {
      field: "period",
      headerName: t("billing.period"),
      width: 240,
      valueGetter: (_value, row) => periodLabel(row.periodStart, row.periodEnd, i18n.language),
    },
    { field: "chargeCount", headerName: t("billing.chargeCount"), width: 110 },
    {
      field: "totalAmount",
      headerName: t("billing.total"),
      width: 140,
      valueGetter: (_value, row) => formatMoney(row.totalAmount, { locale: i18n.language }),
    },
    {
      field: "status",
      headerName: t("billing.status"),
      width: 120,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    {
      field: "actions",
      headerName: "",
      width: 110,
      sortable: false,
      filterable: false,
      disableColumnMenu: true,
      renderCell: (params) => (
        <Stack direction="row" spacing={0.5}>
          <Tooltip title={t("billing.viewDetail")}>
            <IconButton
              size="small"
              aria-label={t("billing.viewDetail")}
              onClick={(event) => {
                event.stopPropagation();
                openStatement(params.row);
              }}
            >
              <VisibilityIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("billing.downloadCsv")}>
            <span>
              <IconButton
                size="small"
                aria-label={t("billing.downloadCsv")}
                disabled={downloadingId === params.row.id}
                onClick={(event) => {
                  event.stopPropagation();
                  void handleDownload("statement", params.row.id, statementFileName(params.row));
                }}
              >
                <DownloadIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      ),
    },
  ];

  const chargeColumns: GridColDef<Charge>[] = [
    { field: "description", headerName: t("billing.description"), flex: 1, minWidth: 200 },
    {
      field: "waybillNo",
      headerName: t("billing.waybill"),
      width: 180,
      valueGetter: (_value, row) => row.waybillNo ?? "-",
    },
    {
      field: "amount",
      headerName: t("billing.amount"),
      width: 160,
      valueGetter: (_value, row) => formatMoney(row.amount, { locale: i18n.language }),
    },
    {
      field: "createdAt",
      headerName: t("billing.createdAt"),
      width: 200,
      valueGetter: (_value, row) => formatDateTime(row.createdAt, { locale: i18n.language }),
    },
  ];

  return (
    <Page title={t("billing.title")} subtitle={t("billing.subtitle")}>
      {bound ? null : (
        <Alert severity="info">
          <Typography variant="subtitle2">{t("auth.pendingTitle")}</Typography>
          <Typography variant="body2">{t("billing.pendingBody")}</Typography>
        </Alert>
      )}

      {downloadError ? (
        <Alert severity="error" onClose={() => setDownloadError(null)}>
          {t("billing.downloadFailed")}
        </Alert>
      ) : null}

      {!bound ? null : (
        <Stack spacing={3}>
          <Section title={t("billing.invoicesTitle")} hint={t("billing.invoicesHint")}>
            {invoices.isLoading ? (
              <LoadingBlock />
            ) : invoices.isError ? (
              <QueryError error={invoices.error} />
            ) : (invoices.data?.items ?? []).length === 0 ? (
              <Card>
                <EmptyState title={t("billing.emptyInvoices")} />
              </Card>
            ) : (
              <DataTable
                rows={invoices.data?.items ?? []}
                columns={invoiceColumns}
                height={360}
                onRowClick={openInvoice}
              />
            )}
          </Section>

          <Section title={t("billing.statementsTitle")} hint={t("billing.statementsHint")}>
            {statements.isLoading ? (
              <LoadingBlock />
            ) : statements.isError ? (
              <QueryError error={statements.error} />
            ) : (statements.data?.items ?? []).length === 0 ? (
              <Card>
                <EmptyState title={t("billing.emptyStatements")} />
              </Card>
            ) : (
              <DataTable
                rows={statements.data?.items ?? []}
                columns={statementColumns}
                height={360}
                onRowClick={openStatement}
              />
            )}
          </Section>

          <Section title={t("billing.charges")} hint={t("billing.chargesHint")}>
            {charges.isLoading ? (
              <LoadingBlock />
            ) : charges.isError ? (
              <QueryError error={charges.error} />
            ) : (charges.data?.items ?? []).length === 0 ? (
              <Card>
                <EmptyState title={t("billing.empty")} />
              </Card>
            ) : (
              <DataTable rows={charges.data?.items ?? []} columns={chargeColumns} height={420} />
            )}
          </Section>
        </Stack>
      )}

      {detail ? (
        <BillingDetailDialog
          title={detail.title}
          detail={detailQuery.data}
          loading={detailQuery.isLoading}
          error={detailQuery.error}
          downloading={downloadingId === detail.id}
          onClose={() => setDetail(null)}
          onDownload={() => void handleDownload(detail.kind, detail.id, detail.fileName)}
        />
      ) : null}
    </Page>
  );
}
