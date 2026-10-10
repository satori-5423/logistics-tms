import { useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import type { GridColDef } from "@mui/x-data-grid";
import type { Order } from "@logistics/contracts";
import { DataTable, Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";

interface LineDraft {
  itemId: string;
  quantity: number;
}

export default function OrdersPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([{ itemId: "", quantity: 1 }]);

  const orders = useQuery({ queryKey: ["orders"], queryFn: () => api.orders.list({ pageSize: 100 }) });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api.mdm.listCustomers() });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.mdm.listWarehouses() });
  const items = useQuery({ queryKey: ["items"], queryFn: () => api.mdm.listItems() });

  const create = useMutation({
    mutationFn: () =>
      api.orders.create({
        customerId,
        warehouseId,
        lines: lines.filter((line) => line.itemId).map((line) => ({ itemId: line.itemId, quantity: line.quantity })),
      }),
    onSuccess: async () => {
      setOpen(false);
      setLines([{ itemId: "", quantity: 1 }]);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const action = useMutation({
    mutationFn: async ({ kind, id }: { kind: "allocate" | "ship" | "cancel"; id: string }) => {
      if (kind === "allocate") return api.orders.allocate(id);
      if (kind === "ship") return api.orders.ship(id);
      return api.orders.cancel(id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const columns: GridColDef<Order>[] = [
    {
      field: "reference",
      headerName: t("orders.reference"),
      width: 160,
      renderCell: (params) => (
        <Button size="small" onClick={() => void navigate({ to: "/orders/$orderId", params: { orderId: params.row.id } })}>
          {params.row.reference}
        </Button>
      ),
    },
    { field: "customerName", headerName: t("orders.customer"), flex: 1, minWidth: 160 },
    { field: "warehouseName", headerName: t("orders.warehouse"), flex: 1, minWidth: 160 },
    {
      field: "status",
      headerName: t("orders.status"),
      width: 140,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    { field: "lineCount", headerName: t("orders.lines"), width: 90 },
    { field: "waybillNo", headerName: t("orders.waybill"), width: 160 },
    {
      field: "actions",
      headerName: "",
      width: 240,
      sortable: false,
      renderCell: (params) => (
        <Stack direction="row" spacing={0.5}>
          {params.row.status === "CREATED" ? (
            <Button size="small" onClick={() => action.mutate({ kind: "allocate", id: params.row.id })}>
              {t("orders.allocate")}
            </Button>
          ) : null}
          {params.row.status === "ALLOCATED" ? (
            <Button size="small" onClick={() => action.mutate({ kind: "ship", id: params.row.id })}>
              {t("orders.ship")}
            </Button>
          ) : null}
          {(params.row.status === "CREATED" || params.row.status === "ALLOCATED") ? (
            <Button size="small" color="inherit" onClick={() => action.mutate({ kind: "cancel", id: params.row.id })}>
              {t("orders.cancelOrder")}
            </Button>
          ) : null}
        </Stack>
      ),
    },
  ];

  return (
    <Page
      title={t("orders.title")}
      subtitle={t("orders.subtitle")}
      actions={
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
          {t("orders.newOrder")}
        </Button>
      }
    >
      {orders.isError ? <ErrorBlock error={orders.error} /> : null}
      {action.isError ? <ErrorBlock error={action.error} /> : null}
      {orders.isLoading ? (
        <LoadingBlock />
      ) : (
        <DataTable
          rows={orders.data?.items ?? []}
          columns={columns}
          onRowClick={(row) => void navigate({ to: "/orders/$orderId", params: { orderId: row.id } })}
        />
      )}

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>{t("orders.newOrder")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label={t("orders.customer")}
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              fullWidth
            >
              {(customers.data?.items ?? []).map((customer) => (
                <MenuItem key={customer.id} value={customer.id}>
                  {customer.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("orders.warehouse")}
              value={warehouseId}
              onChange={(event) => setWarehouseId(event.target.value)}
              fullWidth
            >
              {(warehouses.data?.items ?? []).map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <Stack spacing={1}>
              {lines.map((line, index) => (
                <Stack key={index} direction="row" spacing={1} alignItems="center">
                  <TextField
                    select
                    label={t("orders.item")}
                    value={line.itemId}
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((entry, i) => (i === index ? { ...entry, itemId: event.target.value } : entry)),
                      )
                    }
                    sx={{ flexGrow: 1 }}
                  >
                    {(items.data?.items ?? []).map((item) => (
                      <MenuItem key={item.id} value={item.id}>
                        {item.sku} - {item.name}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    label={t("orders.quantity")}
                    type="number"
                    value={line.quantity}
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((entry, i) =>
                          i === index ? { ...entry, quantity: Number(event.target.value) } : entry,
                        ),
                      )
                    }
                    sx={{ width: 120 }}
                  />
                  <IconButton
                    onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                    disabled={lines.length === 1}
                  >
                    <DeleteIcon />
                  </IconButton>
                </Stack>
              ))}
              <Button startIcon={<AddIcon />} onClick={() => setLines((current) => [...current, { itemId: "", quantity: 1 }])}>
                {t("orders.addLine")}
              </Button>
            </Stack>
            {create.isError ? <ErrorBlock error={create.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!customerId || !warehouseId || create.isPending}
            onClick={() => create.mutate()}
          >
            {t("orders.submit")}
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}
