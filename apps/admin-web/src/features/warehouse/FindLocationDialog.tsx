import { useEffect, useState } from "react";
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Item, Warehouse } from "@logistics/contracts";
import type { PutawaySuggestion } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { parseQuantityInput } from "./putaway.ts";

/** Ranked suggestions; exported so the table can be tested without the dialog state. */
export function SuggestionsTable({ items }: { items: PutawaySuggestion[] }) {
  const { t } = useTranslation();
  return (
    <Table size="small">
      <TableHead>
        <TableRow>
          <TableCell>{t("warehouse.putaway.rank")}</TableCell>
          <TableCell>{t("warehouse.locations.column")}</TableCell>
          <TableCell>{t("warehouse.putaway.zone")}</TableCell>
          <TableCell>{t("warehouse.putaway.capacity")}</TableCell>
          <TableCell>{t("warehouse.putaway.remaining")}</TableCell>
          <TableCell>{t("warehouse.putaway.score")}</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {items.map((suggestion, index) => (
          <TableRow key={suggestion.locationId}>
            <TableCell>{index + 1}</TableCell>
            <TableCell>
              <Stack>
                <Typography variant="body2" sx={{ fontFamily: "monospace" }}>
                  {suggestion.code}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {suggestion.name}
                </Typography>
              </Stack>
            </TableCell>
            <TableCell>
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Chip
                  size="small"
                  variant="outlined"
                  color={suggestion.zoneMatch ? "success" : "default"}
                  label={suggestion.zone || t("warehouse.locations.none")}
                />
                <Typography variant="caption" color="text.secondary">
                  {suggestion.zoneMatch
                    ? t("warehouse.putaway.match")
                    : t("warehouse.putaway.noMatch")}
                </Typography>
              </Stack>
            </TableCell>
            <TableCell>
              {suggestion.capacity === null
                ? t("warehouse.locations.unlimited")
                : suggestion.capacity}
            </TableCell>
            <TableCell>
              {suggestion.remainingCapacity === null
                ? t("warehouse.locations.unlimited")
                : suggestion.remainingCapacity}
            </TableCell>
            <TableCell>{suggestion.score}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export interface FindLocationDialogProps {
  open: boolean;
  warehouses: Warehouse[];
  items: Item[];
  /** Page-level warehouse filter, preselected when the dialog opens. */
  defaultWarehouseId: string;
  onClose: () => void;
}

interface SuggestionQuery {
  warehouseId: string;
  itemId: string;
  quantity: number;
}

/** Capacity-aware putaway suggestions for one item and quantity. */
export default function FindLocationDialog({
  open,
  warehouses,
  items,
  defaultWarehouseId,
  onClose,
}: FindLocationDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId);
  const [itemId, setItemId] = useState("");
  const [quantityText, setQuantityText] = useState("10");
  const [query, setQuery] = useState<SuggestionQuery | null>(null);

  useEffect(() => {
    if (!open) return;
    setWarehouseId(defaultWarehouseId);
    setItemId("");
    setQuantityText("10");
    setQuery(null);
  }, [open, defaultWarehouseId]);

  const quantity = parseQuantityInput(quantityText);
  const suggestions = useQuery({
    queryKey: ["putaway-suggestions", query],
    queryFn: () => api.putaway.suggestions(query!),
    enabled: query !== null,
  });

  function resetQuery() {
    setQuery(null);
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{t("warehouse.putaway.dialogTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t("warehouse.putaway.hint")}
          </Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              select
              label={t("warehouse.warehouse")}
              value={warehouseId}
              onChange={(event) => {
                setWarehouseId(event.target.value);
                resetQuery();
              }}
              sx={{ flexGrow: 1 }}
            >
              {warehouses.map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("warehouse.item")}
              value={itemId}
              onChange={(event) => {
                setItemId(event.target.value);
                resetQuery();
              }}
              sx={{ flexGrow: 1 }}
            >
              {items.map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {item.sku} - {item.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("warehouse.quantity")}
              type="number"
              value={quantityText}
              onChange={(event) => {
                setQuantityText(event.target.value);
                resetQuery();
              }}
              error={quantity === null}
              helperText={quantity === null ? t("warehouse.putaway.quantityInvalid") : undefined}
              slotProps={{ htmlInput: { min: 1, step: 1 } }}
              sx={{ width: { xs: "100%", sm: 140 } }}
            />
          </Stack>

          {query === null ? null : suggestions.isLoading ? (
            <LoadingBlock height={120} />
          ) : suggestions.isError ? (
            <ErrorBlock error={suggestions.error} />
          ) : (suggestions.data?.items.length ?? 0) === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("warehouse.putaway.empty")}
            </Typography>
          ) : (
            <SuggestionsTable items={suggestions.data?.items ?? []} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("actions.cancel")}</Button>
        <Button
          variant="contained"
          disabled={!warehouseId || !itemId || quantity === null || suggestions.isFetching}
          onClick={() => {
            if (quantity !== null) setQuery({ warehouseId, itemId, quantity });
          }}
        >
          {t("warehouse.putaway.search")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
