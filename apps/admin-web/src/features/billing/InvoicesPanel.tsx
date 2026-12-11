import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Invoice } from "@logistics/contracts";
import { DataTable } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { downloadCsv } from "./csv.ts";
import { invoiceCsvFilename } from "./filename.ts";
import { INVOICE_COLUMN_ORDER, type InvoiceColumnField } from "./invoice-layout.ts";
import InvoiceRowActions from "./InvoiceRowActions.tsx";
import { formatMoney, formatPeriod, formatTimestamp } from "./format.ts";
import InvoiceDetailDrawer from "./InvoiceDetailDrawer.tsx";

export default function InvoicesPanel() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const invoices = useQuery({
    queryKey: ["billing", "invoices"],
    queryFn: () => api.billing.listInvoices(),
  });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api.mdm.listCustomers() });
  const customerName = (customerId: string) =>
    customers.data?.items.find((customer) => customer.id === customerId)?.name ?? customerId;

  const exportInvoice = useMutation({
    mutationFn: async (invoice: Invoice) => ({
      invoiceNo: invoice.invoiceNo,
      csv: await api.billing.exportInvoiceCsv(invoice.id),
    }),
    onSuccess: ({ invoiceNo, csv }) => downloadCsv(invoiceCsvFilename(invoiceNo), csv),
  });

  const definitions: Record<InvoiceColumnField, GridColDef<Invoice>> = {
    actions: {
      field: "actions",
      headerName: t("billing.actions"),
      width: 110,
      sortable: false,
      filterable: false,
      renderCell: (params) => (
        <InvoiceRowActions
          invoice={params.row}
          onView={(invoice) => setSelectedId(invoice.id)}
          onExport={(invoice) => exportInvoice.mutate(invoice)}
        />
      ),
    },
    invoiceNo: { field: "invoiceNo", headerName: t("billing.invoiceNo"), width: 180 },
    customerId: {
      field: "customerId",
      headerName: t("billing.customer"),
      width: 200,
      valueGetter: (_value, row) => customerName(row.customerId),
    },
    period: {
      field: "period",
      headerName: t("billing.period"),
      width: 210,
      sortable: false,
      valueGetter: (_value, row) => formatPeriod(row.periodStart, row.periodEnd),
    },
    totalAmount: {
      field: "totalAmount",
      headerName: t("billing.total"),
      width: 150,
      valueGetter: (_value, row) => formatMoney(row.totalAmount),
    },
    issuedAt: {
      field: "issuedAt",
      headerName: t("billing.issuedAt"),
      width: 200,
      valueGetter: (_value, row) => formatTimestamp(row.issuedAt, i18n.language),
    },
  };
  const columns = INVOICE_COLUMN_ORDER.map((field) => definitions[field]);

  return (
    <>
      {invoices.isError ? <ErrorBlock error={invoices.error} /> : null}
      {exportInvoice.isError ? <ErrorBlock error={exportInvoice.error} /> : null}
      {invoices.isLoading ? (
        <LoadingBlock />
      ) : (
        <DataTable
          rows={invoices.data?.items ?? []}
          columns={columns}
          onRowClick={(row) => setSelectedId(row.id)}
        />
      )}
      <InvoiceDetailDrawer
        key={selectedId ?? "none"}
        invoiceId={selectedId}
        customers={customers.data?.items ?? []}
        onClose={() => setSelectedId(null)}
      />
    </>
  );
}
