import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { StockLocation } from "@logistics/api-client";
import type { Stock } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import { canAssignLocation, locationsForWarehouse } from "./locations.ts";

export interface AssignLocationDialogProps {
  stock: Stock | null;
  locations: StockLocation[];
  onClose: () => void;
}

/** Manual putaway: move one stock row into an active location or clear it. */
export default function AssignLocationDialog({ stock, locations, onClose }: AssignLocationDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [locationId, setLocationId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setLocationId(stock?.locationId ?? "");
  }, [stock?.id]);

  const candidates = locationsForWarehouse(locations, stock?.warehouseId ?? "");
  const selected = candidates.find((location) => location.id === locationId);
  const canSave =
    stock !== null &&
    locationId !== "" &&
    locationId !== (stock.locationId ?? "") &&
    canAssignLocation(selected);

  const assign = useMutation({
    mutationFn: (targetId: string | null) => api.stock.assignLocation(stock!.id, targetId),
    onSuccess: async (_result, targetId) => {
      setNotice(targetId === null ? "warehouse.locations.cleared" : "warehouse.locations.assigned");
      await queryClient.invalidateQueries({ queryKey: ["stock"] });
      onClose();
    },
  });

  return (
    <>
      <Dialog open={stock !== null} onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>{t("warehouse.locations.assignTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {stock ? (
              <Typography variant="body2" color="text.secondary">
                {stock.itemName}
                {stock.batch ? ` / ${stock.batch}` : ""}
              </Typography>
            ) : null}
            <TextField
              select
              label={t("warehouse.locations.column")}
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
              helperText={t("warehouse.locations.assignHint")}
              fullWidth
            >
              <MenuItem value="">{t("warehouse.locations.none")}</MenuItem>
              {candidates.map((location) => (
                <MenuItem key={location.id} value={location.id} disabled={!location.active}>
                  {location.code} - {location.name}
                  {location.active ? "" : ` (${t("warehouse.locations.archived")})`}
                </MenuItem>
              ))}
            </TextField>
            {assign.isError ? <ErrorBlock error={assign.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
          {stock?.locationId ? (
            <Button
              color="inherit"
              disabled={assign.isPending}
              onClick={() => assign.mutate(null)}
            >
              {t("warehouse.locations.clear")}
            </Button>
          ) : null}
          <Button variant="contained" disabled={!canSave || assign.isPending} onClick={() => assign.mutate(locationId)}>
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
