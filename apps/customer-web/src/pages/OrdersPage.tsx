import { useState } from "react";
import { Alert, Button, Typography } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Order } from "@logistics/contracts";
import { DataTable, Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import CreateOrderDialog from "../features/orders/CreateOrderDialog.tsx";

export default function OrdersPage() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);

  const orders = useQuery({
    queryKey: ["my-orders"],
    queryFn: () => api.orders.list({ pageSize: 100 }),
    enabled: Boolean(principal?.customerId),
  });

  if (!principal?.customerId) {
    return (
      <Page title={t("orders.title")}>
        <Alert severity="info">
          <Typography variant="subtitle2">{t("auth.pendingTitle")}</Typography>
          <Typography variant="body2">{t("auth.pendingBody")}</Typography>
        </Alert>
      </Page>
    );
  }

  const columns: GridColDef<Order>[] = [
    { field: "reference", headerName: t("orders.reference"), width: 170 },
    {
      field: "status",
      headerName: t("orders.status"),
      width: 150,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    { field: "warehouseName", headerName: t("orders.warehouse"), flex: 1, minWidth: 180 },
    { field: "lineCount", headerName: t("orders.lines"), width: 90 },
    { field: "waybillNo", headerName: t("orders.waybill"), width: 180 },
    {
      field: "createdAt",
      headerName: t("orders.createdAt"),
      width: 200,
      valueGetter: (_value, row) => new Date(row.createdAt).toLocaleString(i18n.language),
    },
  ];

  return (
    <Page
      title={t("orders.title")}
      subtitle={t("orders.customerSubtitle")}
      actions={
        <Button variant="contained" onClick={() => setCreating(true)}>
          {t("orders.form.createOrder")}
        </Button>
      }
    >
      {orders.isError ? <ErrorBlock error={orders.error} /> : null}
      {orders.isLoading ? (
        <LoadingBlock />
      ) : (
        <DataTable
          rows={orders.data?.items ?? []}
          columns={columns}
          onRowClick={(row) => void navigate({ to: "/orders/$orderId", params: { orderId: row.id } })}
        />
      )}

      {creating ? (
        <CreateOrderDialog
          onClose={() => setCreating(false)}
          onCreated={(order) => {
            setCreating(false);
            void queryClient.invalidateQueries({ queryKey: ["my-orders"] });
            void navigate({ to: "/orders/$orderId", params: { orderId: order.id } });
          }}
        />
      ) : null}
    </Page>
  );
}
