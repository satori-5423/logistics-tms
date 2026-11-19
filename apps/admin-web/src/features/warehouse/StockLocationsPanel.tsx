import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { StockLocation } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import { canArchiveLocation, locationsForWarehouse } from "./locations.ts";

export interface StockLocationsPanelProps {
  locations: StockLocation[];
  warehouses: Warehouse[];
  /** Page-level warehouse filter; empty means every warehouse. */
  warehouseId: string;
  loading: boolean;
  error: unknown;
}

export default function StockLocationsPanel({
  locations,
  warehouses,
  warehouseId,
  loading,
  error,
}: StockLocationsPanelProps) {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [open, setOpen] = useState(false);
  const [formWarehouseId, setFormWarehouseId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (open && formWarehouseId === "" && warehouseId !== "") setFormWarehouseId(warehouseId);
  }, [open, formWarehouseId, warehouseId]);

  const warehouseNames = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  const visible = warehouseId ? locationsForWarehouse(locations, warehouseId) : locations;

  const create = useMutation({
    mutationFn: () =>
      api.locations.create({
        warehouseId: formWarehouseId,
        code: code.trim(),
        name: name.trim(),
      }),
    onSuccess: async () => {
      setOpen(false);
      setCode("");
      setName("");
      setNotice("warehouse.locations.created");
      await queryClient.invalidateQueries({ queryKey: ["locations"] });
    },
  });

  const archive = useMutation({
    mutationFn: (id: string) => api.locations.update(id, { active: false }),
    onSuccess: async () => {
      setNotice("warehouse.locations.archivedNotice");
      await queryClient.invalidateQueries({ queryKey: ["locations"] });
    },
  });

  return (
    <>
      <Card>
        <CardContent>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            spacing={1}
            flexWrap="wrap"
            useFlexGap
          >
            <Typography variant="subtitle2">{t("warehouse.locations.title")}</Typography>
            {canWrite ? (
              <Button
                size="small"
                startIcon={<AddIcon />}
                onClick={() => {
                  setFormWarehouseId(warehouseId);
                  setOpen(true);
                }}
              >
                {t("warehouse.locations.new")}
              </Button>
            ) : null}
          </Stack>

          {error ? (
            isForbidden(error) ? (
              <Alert severity="warning">{t("common.noPermission")}</Alert>
            ) : (
              <ErrorBlock error={error} />
            )
          ) : loading ? (
            <LoadingBlock height={120} />
          ) : visible.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("warehouse.locations.empty")}
            </Typography>
          ) : (
            <Stack divider={<Divider />} spacing={1}>
              {visible.map((location) => (
                <Stack
                  key={location.id}
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  justifyContent="space-between"
                  alignItems={{ xs: "flex-start", sm: "center" }}
                >
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography variant="body2" sx={{ fontFamily: "monospace" }}>
                      {location.code}
                    </Typography>
                    <Typography variant="body2">{location.name}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {warehouseNames.get(location.warehouseId) ?? location.warehouseId}
                    </Typography>
                    <Chip
                      size="small"
                      variant="outlined"
                      color={location.active ? "success" : "default"}
                      label={
                        location.active
                          ? t("warehouse.locations.active")
                          : t("warehouse.locations.archived")
                      }
                    />
                  </Stack>
                  {canWrite && canArchiveLocation(location) ? (
                    <Button
                      size="small"
                      color="inherit"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate(location.id)}
                    >
                      {t("warehouse.locations.archive")}
                    </Button>
                  ) : null}
                </Stack>
              ))}
            </Stack>
          )}

          {archive.isError ? <ErrorBlock error={archive.error} /> : null}
        </CardContent>
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t("warehouse.locations.createTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label={t("warehouse.warehouse")}
              value={formWarehouseId}
              onChange={(event) => setFormWarehouseId(event.target.value)}
              required
              fullWidth
            >
              {warehouses.map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("warehouse.locations.code")}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
              fullWidth
            />
            <TextField
              label={t("warehouse.locations.name")}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              fullWidth
            />
            {create.isError ? <ErrorBlock error={create.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!formWarehouseId || !code.trim() || !name.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            {t("actions.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
