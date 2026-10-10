import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Charge } from "@logistics/contracts";
import { DataTable, Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";

export default function ChargesPage() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const charges = useQuery({ queryKey: ["charges"], queryFn: () => api.charges.list() });

  const columns: GridColDef<Charge>[] = [
    { field: "description", headerName: t("billing.description"), flex: 1, minWidth: 200 },
    { field: "orderId", headerName: t("billing.orderId"), width: 300 },
    { field: "waybillNo", headerName: t("billing.waybill"), width: 180 },
    {
      field: "amount",
      headerName: t("billing.amount"),
      width: 160,
      valueGetter: (_value, row) => `${(row.amount.amount / 100).toFixed(2)} ${row.amount.currency}`,
    },
    {
      field: "createdAt",
      headerName: t("orders.createdAt"),
      width: 200,
      valueGetter: (_value, row) => new Date(row.createdAt).toLocaleString(i18n.language),
    },
  ];

  return (
    <Page title={t("billing.title")} subtitle={t("billing.subtitle")}>
      {charges.isError ? <ErrorBlock error={charges.error} /> : null}
      {charges.isLoading ? <LoadingBlock /> : <DataTable rows={charges.data?.items ?? []} columns={columns} />}
    </Page>
  );
}
