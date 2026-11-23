import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Item, Warehouse } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import FindLocationDialog from "./FindLocationDialog.tsx";

export interface PutawayPanelProps {
  warehouses: Warehouse[];
  items: Item[];
  /** Page-level warehouse filter; the suggestion dialog preselects it. */
  warehouseId: string;
}

/** Item zone rules plus the capacity-aware "Find location" suggestion dialog. */
export default function PutawayPanel({ warehouses, items, warehouseId }: PutawayPanelProps) {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [findOpen, setFindOpen] = useState(false);
  const [itemId, setItemId] = useState("");
  const [zone, setZone] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const rules = useQuery({ queryKey: ["item-zones"], queryFn: () => api.putaway.listZones() });

  async function refreshRules() {
    await queryClient.invalidateQueries({ queryKey: ["item-zones"] });
    await queryClient.invalidateQueries({ queryKey: ["putaway-suggestions"] });
  }

  const put = useMutation({
    mutationFn: () => api.putaway.putZone({ itemId, zone: zone.trim() }),
    onSuccess: async () => {
      setItemId("");
      setZone("");
      setNotice("warehouse.putaway.ruleSaved");
      await refreshRules();
    },
  });

  const remove = useMutation({
    mutationFn: (ruleItemId: string) => api.putaway.deleteZone(ruleItemId),
    onSuccess: async () => {
      setNotice("warehouse.putaway.ruleDeleted");
      await refreshRules();
    },
  });

  const canSubmit = itemId !== "" && zone.trim() !== "" && zone.trim().length <= 64;

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              justifyContent="space-between"
              spacing={1}
              useFlexGap
            >
              <Stack>
                <Typography variant="subtitle2">{t("warehouse.putaway.zoneRules")}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {t("warehouse.putaway.zoneRulesHint")}
                </Typography>
              </Stack>
              <Button size="small" onClick={() => setFindOpen(true)} sx={{ alignSelf: { xs: "flex-start", sm: "center" } }}>
                {t("warehouse.putaway.findLocation")}
              </Button>
            </Stack>

            {rules.isError ? (
              isForbidden(rules.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={rules.error} />
              )
            ) : rules.isLoading ? (
              <LoadingBlock height={100} />
            ) : (rules.data?.items.length ?? 0) === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("warehouse.putaway.emptyRules")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1}>
                {(rules.data?.items ?? []).map((rule) => (
                  <Stack
                    key={rule.itemId}
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", sm: "center" }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2">{rule.itemName}</Typography>
                      <Chip size="small" variant="outlined" label={rule.zone} />
                      <Typography variant="caption" color="text.secondary">
                        {formatDateTime(rule.updatedAt, { locale: i18n.language })}
                      </Typography>
                    </Stack>
                    {canWrite ? (
                      <Button
                        size="small"
                        color="inherit"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(rule.itemId)}
                      >
                        {t("warehouse.putaway.delete")}
                      </Button>
                    ) : null}
                  </Stack>
                ))}
              </Stack>
            )}

            {canWrite ? (
              <Stack
                direction={{ xs: "column", md: "row" }}
                spacing={1}
                alignItems={{ md: "center" }}
              >
                <TextField
                  select
                  size="small"
                  label={t("warehouse.item")}
                  value={itemId}
                  onChange={(event) => setItemId(event.target.value)}
                  sx={{ flexGrow: 1 }}
                >
                  {items.map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      {item.sku} - {item.name}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  size="small"
                  label={t("warehouse.putaway.itemZone")}
                  value={zone}
                  onChange={(event) => setZone(event.target.value)}
                  slotProps={{ htmlInput: { maxLength: 64 } }}
                  sx={{ width: { xs: "100%", md: 220 } }}
                />
                <Button
                  variant="contained"
                  disabled={!canSubmit || put.isPending}
                  onClick={() => put.mutate()}
                >
                  {t("warehouse.putaway.addRule")}
                </Button>
              </Stack>
            ) : null}

            {put.isError ? <ErrorBlock error={put.error} /> : null}
            {remove.isError ? <ErrorBlock error={remove.error} /> : null}
          </Stack>
        </CardContent>
      </Card>

      <FindLocationDialog
        open={findOpen}
        warehouses={warehouses}
        items={items}
        defaultWarehouseId={warehouseId}
        onClose={() => setFindOpen(false)}
      />

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
