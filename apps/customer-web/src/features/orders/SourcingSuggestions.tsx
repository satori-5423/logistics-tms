import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { WarehouseSourcingItem } from "@logistics/api-client";
import { summarizeShortages } from "./sourcing.ts";

export type SourcingStatus = "idle" | "loading" | "ready" | "error";

export interface SourcingSuggestionsProps {
  status: SourcingStatus;
  items: WarehouseSourcingItem[];
  selectedWarehouseId: string;
  onUse: (warehouseId: string) => void;
}

export default function SourcingSuggestions({
  status,
  items,
  selectedWarehouseId,
  onUse,
}: SourcingSuggestionsProps) {
  const { t } = useTranslation();
  const suggestions = items.slice(0, 3);
  const noneAvailable = suggestions.length > 0 && !suggestions.some((item) => item.available);

  return (
    <Box sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
      <Typography variant="subtitle2" gutterBottom>
        {t("orders.form.suggestedWarehouses")}
      </Typography>
      {status === "loading" ? (
        <Typography variant="body2" color="text.secondary">
          {t("orders.form.sourcingLoading")}
        </Typography>
      ) : status === "error" ? (
        <Typography variant="body2" color="text.secondary">
          {t("orders.form.sourcingUnavailable")}
        </Typography>
      ) : suggestions.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("orders.form.noSuggestions")}
        </Typography>
      ) : (
        <Stack spacing={1}>
          {noneAvailable ? <Alert severity="warning">{t("orders.form.noAvailableWarehouse")}</Alert> : null}
          {suggestions.map((item) => {
            const shortage = summarizeShortages(item.shortages);
            const selected = item.warehouse.id === selectedWarehouseId;
            return (
              <Box key={item.warehouse.id} sx={{ p: 1, border: 1, borderColor: "divider", borderRadius: 1 }}>
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  alignItems={{ xs: "flex-start", sm: "center" }}
                  flexWrap="wrap"
                  useFlexGap
                >
                  <Box sx={{ flexGrow: 1, minWidth: 160 }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2">
                        {item.warehouse.code} - {item.warehouse.name}
                      </Typography>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={item.available ? "success" : "warning"}
                        label={
                          item.available
                            ? t("orders.form.warehouseAvailable")
                            : t("orders.form.warehouseShortage")
                        }
                      />
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {item.warehouse.city}
                      {shortage.units > 0
                        ? ` - ${t("orders.form.shortageSummary", {
                            units: shortage.units,
                            items: shortage.items,
                          })}`
                        : ""}
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    variant={selected ? "outlined" : "contained"}
                    disabled={selected}
                    onClick={() => onUse(item.warehouse.id)}
                  >
                    {selected ? t("orders.form.selected") : t("orders.form.useWarehouse")}
                  </Button>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
