import { useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Shipment, Warehouse } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { availableShipments, isPickWaveDraftValid, shipmentLabel } from "./pickwaves.ts";

export interface CreatePickWaveDialogProps {
  open: boolean;
  warehouses: Warehouse[];
  shipments: Shipment[];
  loading: boolean;
  shipmentsError: unknown;
  createError: unknown;
  pending: boolean;
  onClose: () => void;
  onSubmit: (input: { warehouseId: string; shipmentIds: string[] }) => void;
}

/** Groups CREATED shipments of one warehouse into a new pick wave. */
export default function CreatePickWaveDialog({
  open,
  warehouses,
  shipments,
  loading,
  shipmentsError,
  createError,
  pending,
  onClose,
  onSubmit,
}: CreatePickWaveDialogProps) {
  const { t, i18n } = useTranslation();
  const [warehouseId, setWarehouseId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setWarehouseId("");
    setSelected([]);
  }, [open]);

  const options = availableShipments(shipments, warehouseId);
  const valid = isPickWaveDraftValid({ warehouseId, shipmentIds: selected });

  function toggle(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("warehouse.pickWaves.createTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t("warehouse.pickWaves.createHint")}
          </Typography>
          <TextField
            select
            label={t("warehouse.warehouse")}
            value={warehouseId}
            onChange={(event) => {
              setWarehouseId(event.target.value);
              setSelected([]);
            }}
            fullWidth
          >
            {warehouses.map((warehouse) => (
              <MenuItem key={warehouse.id} value={warehouse.id}>
                {warehouse.name}
              </MenuItem>
            ))}
          </TextField>

          {shipmentsError ? (
            <ErrorBlock error={shipmentsError} />
          ) : loading ? (
            <LoadingBlock height={100} />
          ) : warehouseId === "" ? null : options.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("warehouse.pickWaves.noShipments")}
            </Typography>
          ) : (
            <Stack spacing={0.5}>
              <Typography variant="subtitle2">{t("warehouse.pickWaves.selectShipments")}</Typography>
              {options.map((shipment) => (
                <FormControlLabel
                  key={shipment.id}
                  control={
                    <Checkbox checked={selected.includes(shipment.id)} onChange={() => toggle(shipment.id)} />
                  }
                  label={
                    <Stack>
                      <Typography variant="body2">{shipmentLabel(shipment)}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatDateTime(shipment.createdAt, { locale: i18n.language })}
                      </Typography>
                    </Stack>
                  }
                />
              ))}
              <Typography variant="caption" color="text.secondary">
                {t("warehouse.pickWaves.selected", { count: selected.length })}
              </Typography>
            </Stack>
          )}

          {createError ? <ErrorBlock error={createError} /> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("actions.cancel")}</Button>
        <Button
          variant="contained"
          disabled={!valid || pending}
          onClick={() => onSubmit({ warehouseId, shipmentIds: selected })}
        >
          {t("warehouse.pickWaves.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
