import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Charge } from "@logistics/contracts";
import { DataTable } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { formatMoney, formatTimestamp } from "./format.ts";
import { customerLabel, orderLabel } from "./lookup.ts";

export default function ChargesPanel() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const charges = useQuery({ queryKey: ["charges"], queryFn: () => api.charges.list() });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api.mdm.listCustomers() });
  const orders = useQuery({
    queryKey: ["orders", "billing-lookup"],
    queryFn: () => api.orders.list({ pageSize: 200 }),
  });

  const columns: GridColDef<Charge>[] = [
    {
      field: "customerId",
      headerName: t("billing.customer"),
      width: 200,
      valueGetter: (_value, row) => customerLabel(customers.data?.items ?? [], row.customerId),
    },
    {
      field: "orderId",
      headerName: t("billing.order"),
      width: 180,
      valueGetter: (_value, row) => orderLabel(orders.data?.items ?? [], row.orderId),
    },
    { field: "description", headerName: t("billing.description"), flex: 1, minWidth: 220 },
    { field: "waybillNo", headerName: t("billing.waybill"), width: 180 },
    {
      field: "amount",
      headerName: t("billing.amount"),
      width: 160,
      valueGetter: (_value, row) => formatMoney(row.amount),
    },
    {
      field: "createdAt",
      headerName: t("billing.createdAt"),
      width: 200,
      valueGetter: (_value, row) => formatTimestamp(row.createdAt, i18n.language),
    },
  ];

  return (
    <>
      {charges.isError ? <ErrorBlock error={charges.error} /> : null}
      {charges.isLoading ? (
        <LoadingBlock />
      ) : (
        <DataTable rows={charges.data?.items ?? []} columns={columns} />
      )}
    </>
  );
}
