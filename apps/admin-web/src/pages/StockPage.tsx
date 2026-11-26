import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Stock } from "@logistics/contracts";
import { DataTable, Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import { isForbidden } from "../features/orders/lib.ts";
import AsnPanel from "../features/warehouse/AsnPanel.tsx";
import AssignLocationDialog from "../features/warehouse/AssignLocationDialog.tsx";
import CycleCountsPanel from "../features/warehouse/CycleCountsPanel.tsx";
import PickWavesPanel from "../features/warehouse/PickWavesPanel.tsx";
import PutawayPanel from "../features/warehouse/PutawayPanel.tsx";
import ReturnsPanel from "../features/warehouse/ReturnsPanel.tsx";
import StockLocationsPanel from "../features/warehouse/StockLocationsPanel.tsx";
import {
  activeLocations,
  locationCode,
  locationsForWarehouse,
  scrollToLocations,
} from "../features/warehouse/locations.ts";

export default function StockPage() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");
  const [open, setOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState(10);
  const [batch, setBatch] = useState("");
  const [filterWarehouseId, setFilterWarehouseId] = useState("");
  const [filterLocationId, setFilterLocationId] = useState("");
  const [assignTarget, setAssignTarget] = useState<Stock | null>(null);
  const [locationsHighlighted, setLocationsHighlighted] = useState(false);
  const locationsHighlightTimer = useRef<number | null>(null);

  const stock = useQuery({
    queryKey: ["stock", filterWarehouseId, filterLocationId],
    queryFn: () =>
      api.stock.list(filterWarehouseId || undefined, filterLocationId || undefined),
    placeholderData: keepPreviousData,
  });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.mdm.listWarehouses() });
  const locations = useQuery({ queryKey: ["locations"], queryFn: () => api.locations.list() });
  const items = useQuery({ queryKey: ["items"], queryFn: () => api.mdm.listItems() });

  useEffect(
    () => () => {
      if (locationsHighlightTimer.current !== null) {
        window.clearTimeout(locationsHighlightTimer.current);
      }
    },
    [],
  );

  function manageLocations() {
    scrollToLocations();
    setLocationsHighlighted(true);
    if (locationsHighlightTimer.current !== null) {
      window.clearTimeout(locationsHighlightTimer.current);
    }
    locationsHighlightTimer.current = window.setTimeout(
      () => setLocationsHighlighted(false),
      2200,
    );
  }

  const allLocations = locations.data?.items ?? [];
  const filterLocations = activeLocations(
    filterWarehouseId ? locationsForWarehouse(allLocations, filterWarehouseId) : allLocations,
  );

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
    {
      field: "locationId",
      headerName: t("warehouse.locations.column"),
      width: 210,
      sortable: false,
      renderCell: (params) => {
        const code = locationCode(params.row.locationId, allLocations) ?? t("warehouse.locations.none");
        return (
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Typography variant="body2">{code}</Typography>
            <Button
              size="small"
              aria-label={t("warehouse.locations.manageFor", { code })}
              title={t("warehouse.locations.manageHint")}
              onClick={(event) => {
                event.stopPropagation();
                manageLocations();
              }}
            >
              {t("warehouse.locations.manage")}
            </Button>
          </Stack>
        );
      },
    },
    ...(canWrite
      ? [
          {
            field: "actions",
            headerName: t("warehouse.locations.actions"),
            width: 120,
            sortable: false,
            renderCell: (params: { row: Stock }) => (
              <Button size="small" onClick={() => setAssignTarget(params.row)}>
                {t("warehouse.locations.assign")}
              </Button>
            ),
          } satisfies GridColDef<Stock>,
        ]
      : []),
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
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
        <TextField
          select
          size="small"
          label={t("warehouse.warehouse")}
          value={filterWarehouseId}
          onChange={(event) => {
            setFilterWarehouseId(event.target.value);
            setFilterLocationId("");
          }}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="">{t("warehouse.locations.allWarehouses")}</MenuItem>
          {(warehouses.data?.items ?? []).map((warehouse) => (
            <MenuItem key={warehouse.id} value={warehouse.id}>
              {warehouse.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label={t("warehouse.locations.column")}
          value={filterLocationId}
          onChange={(event) => setFilterLocationId(event.target.value)}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="">{t("warehouse.locations.allLocations")}</MenuItem>
          {filterLocations.map((location) => (
            <MenuItem key={location.id} value={location.id}>
              {location.code} - {location.name}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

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

      <AsnPanel warehouses={warehouses.data?.items ?? []} />

      <ReturnsPanel warehouses={warehouses.data?.items ?? []} />

      <StockLocationsPanel
        locations={allLocations}
        warehouses={warehouses.data?.items ?? []}
        warehouseId={filterWarehouseId}
        loading={locations.isLoading}
        error={locations.error}
        highlighted={locationsHighlighted}
      />

      <PutawayPanel
        warehouses={warehouses.data?.items ?? []}
        items={items.data?.items ?? []}
        warehouseId={filterWarehouseId}
      />

      <PickWavesPanel warehouses={warehouses.data?.items ?? []} />

      <AssignLocationDialog
        stock={assignTarget}
        locations={allLocations}
        onClose={() => setAssignTarget(null)}
      />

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
