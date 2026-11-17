import { useState } from "react";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Stock } from "@logistics/contracts";
import { DataTable, Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import { isForbidden } from "../features/orders/lib.ts";
import CycleCountsPanel from "../features/warehouse/CycleCountsPanel.tsx";

export default function StockPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState(10);
  const [batch, setBatch] = useState("");

  const stock = useQuery({ queryKey: ["stock"], queryFn: () => api.stock.list() });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.mdm.listWarehouses() });
  const items = useQuery({ queryKey: ["items"], queryFn: () => api.mdm.listItems() });

  const receive = useMutation({
    mutationFn: () =>
      api.stock.receive({
        warehouseId,
        itemId,
        quantity,
        ...(batch ? { batch } : {}),
      }),
    onSuccess: async () => {
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["stock"] });
    },
  });

  const columns: GridColDef<Stock>[] = [
    { field: "itemName", headerName: t("warehouse.item"), flex: 1, minWidth: 180 },
    { field: "batch", headerName: t("warehouse.batch"), width: 140 },
    { field: "expiryDate", headerName: t("warehouse.expiry"), width: 140 },
    { field: "qtyOnHand", headerName: t("warehouse.qtyOnHand"), width: 130 },
    { field: "qtyAllocated", headerName: t("warehouse.qtyAllocated"), width: 140 },
    { field: "qtyAvailable", headerName: t("warehouse.qtyAvailable"), width: 140 },
  ];

  return (
    <Page
      title={t("warehouse.title")}
      subtitle={t("warehouse.subtitle")}
      actions={
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          disabled={stock.isError}
          onClick={() => setOpen(true)}
        >
          {t("warehouse.receive")}
        </Button>
      }
    >
      {stock.isError ? (
        isForbidden(stock.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={stock.error} />
        )
      ) : stock.isLoading ? (
        <LoadingBlock />
      ) : (
        <DataTable rows={stock.data?.items ?? []} columns={columns} />
      )}

      <CycleCountsPanel />

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t("warehouse.receive")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label={t("warehouse.warehouse")} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              {(warehouses.data?.items ?? []).map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField select label={t("warehouse.item")} value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {(items.data?.items ?? []).map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {item.sku} - {item.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={t("warehouse.quantity")} type="number" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
            <TextField label={t("warehouse.batch")} value={batch} onChange={(e) => setBatch(e.target.value)} />
            {receive.isError ? <ErrorBlock error={receive.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("actions.cancel")}</Button>
          <Button variant="contained" disabled={!warehouseId || !itemId || receive.isPending} onClick={() => receive.mutate()}>
            {t("actions.save")}
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}
