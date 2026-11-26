import { useEffect, useMemo, useState } from "react";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { StockLocation } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import {
  canArchiveLocation,
  LOCATIONS_SECTION_ID,
  locationDraftErrors,
  locationsCardSx,
  locationsForWarehouse,
  parseCapacityInput,
  stockUnitsByLocation,
} from "./locations.ts";

export interface StockLocationsPanelProps {
  locations: StockLocation[];
  warehouses: Warehouse[];
  /** Page-level warehouse filter; empty means every warehouse. */
  warehouseId: string;
  loading: boolean;
  error: unknown;
  /** Momentary outline after the stock grid jumps to this section. */
  highlighted?: boolean;
}

export default function StockLocationsPanel({
  locations,
  warehouses,
  warehouseId,
  loading,
  error,
  highlighted = false,
}: StockLocationsPanelProps) {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [open, setOpen] = useState(false);
  const [formWarehouseId, setFormWarehouseId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [zone, setZone] = useState("");
  const [capacityText, setCapacityText] = useState("");
  const [editTarget, setEditTarget] = useState<StockLocation | null>(null);
  const [editZone, setEditZone] = useState("");
  const [editCapacityText, setEditCapacityText] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (open && formWarehouseId === "" && warehouseId !== "") setFormWarehouseId(warehouseId);
  }, [open, formWarehouseId, warehouseId]);

  const warehouseNames = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  const visible = warehouseId ? locationsForWarehouse(locations, warehouseId) : locations;

  // Capacity usage needs every stock row, not just the page-level filter.
  const stock = useQuery({ queryKey: ["stock", "by-location"], queryFn: () => api.stock.list() });
  const unitsByLocation = useMemo(
    () => stockUnitsByLocation(stock.data?.items ?? []),
    [stock.data],
  );

  const capacity = parseCapacityInput(capacityText);
  const editCapacity = parseCapacityInput(editCapacityText);
  const draftErrors = locationDraftErrors({
    warehouseId: formWarehouseId,
    code,
    name,
  });
  const showDraftErrors = submitAttempted;

  const create = useMutation({
    mutationFn: () =>
      api.locations.create({
        warehouseId: formWarehouseId,
        code: code.trim(),
        name: name.trim(),
        zone: zone.trim(),
        capacity: capacity.valid ? capacity.capacity : null,
      }),
    onSuccess: async () => {
      setOpen(false);
      setCode("");
      setName("");
      setZone("");
      setCapacityText("");
      setNotice("warehouse.locations.created");
      await queryClient.invalidateQueries({ queryKey: ["locations"] });
    },
  });

  const update = useMutation({
    mutationFn: () => {
      if (!editTarget || !editCapacity.valid) throw new Error("invalid capacity");
      return api.locations.update(editTarget.id, {
        zone: editZone.trim(),
        capacity: editCapacity.capacity,
      });
    },
    onSuccess: async () => {
      setEditTarget(null);
      setNotice("warehouse.locations.updatedNotice");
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
      <Card
        id={LOCATIONS_SECTION_ID}
        tabIndex={-1}
        data-highlighted={highlighted ? "true" : undefined}
        sx={locationsCardSx(highlighted)}
      >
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
                  setSubmitAttempted(false);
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
                    {location.zone ? <Chip size="small" variant="outlined" label={location.zone} /> : null}
                    <Typography variant="caption" color="text.secondary">
                      {location.capacity === null
                        ? t("warehouse.locations.unitsValue", {
                            units: unitsByLocation.get(location.id) ?? 0,
                          })
                        : t("warehouse.locations.capacityValue", {
                            units: unitsByLocation.get(location.id) ?? 0,
                            capacity: location.capacity,
                          })}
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
                  {canWrite ? (
                    <Stack direction="row" spacing={0.5}>
                      <Button
                        size="small"
                        color="inherit"
                        onClick={() => {
                          setEditTarget(location);
                          setEditZone(location.zone);
                          setEditCapacityText(location.capacity === null ? "" : String(location.capacity));
                          update.reset();
                        }}
                      >
                        {t("warehouse.locations.edit")}
                      </Button>
                      {canArchiveLocation(location) ? (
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
              error={showDraftErrors && draftErrors.warehouseId}
              helperText={
                showDraftErrors && draftErrors.warehouseId
                  ? t("warehouse.locations.warehouseRequired")
                  : undefined
              }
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
              error={showDraftErrors && draftErrors.code}
              helperText={
                showDraftErrors && draftErrors.code
                  ? t("warehouse.locations.codeRequired")
                  : undefined
              }
              required
              fullWidth
            />
            <TextField
              label={t("warehouse.locations.name")}
              value={name}
              onChange={(event) => setName(event.target.value)}
              error={showDraftErrors && draftErrors.name}
              helperText={
                showDraftErrors && draftErrors.name
                  ? t("warehouse.locations.nameRequired")
                  : undefined
              }
              required
              fullWidth
            />
            <TextField
              label={t("warehouse.locations.zone")}
              value={zone}
              onChange={(event) => setZone(event.target.value)}
              fullWidth
            />
            <TextField
              label={t("warehouse.locations.capacity")}
              value={capacityText}
              onChange={(event) => setCapacityText(event.target.value)}
              type="number"
              error={!capacity.valid}
              helperText={
                capacity.valid ? t("warehouse.locations.capacityHint") : t("warehouse.locations.capacityInvalid")
              }
              slotProps={{ htmlInput: { min: 0, step: 1 } }}
              fullWidth
            />
            {create.isError ? <ErrorBlock error={create.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={create.isPending}
            onClick={() => {
              setSubmitAttempted(true);
              if (
                !draftErrors.warehouseId &&
                !draftErrors.code &&
                !draftErrors.name &&
                capacity.valid
              ) {
                create.mutate();
              }
            }}
          >
            {t("actions.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={editTarget !== null} onClose={() => setEditTarget(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          {t("warehouse.locations.editTitle", { code: editTarget?.code ?? "" })}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label={t("warehouse.locations.zone")}
              value={editZone}
              onChange={(event) => setEditZone(event.target.value)}
              fullWidth
            />
            <TextField
              label={t("warehouse.locations.capacity")}
              value={editCapacityText}
              onChange={(event) => setEditCapacityText(event.target.value)}
              type="number"
              error={!editCapacity.valid}
              helperText={
                editCapacity.valid
                  ? t("warehouse.locations.capacityHint")
                  : t("warehouse.locations.capacityInvalid")
              }
              slotProps={{ htmlInput: { min: 0, step: 1 } }}
              fullWidth
            />
            {update.isError ? <ErrorBlock error={update.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditTarget(null)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!editCapacity.valid || update.isPending}
            onClick={() => update.mutate()}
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
