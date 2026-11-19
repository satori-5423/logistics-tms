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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ReturnDisposition, ReturnStatus } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import {
  buildDisposeInput,
  canDisposeReturn,
  defaultDispositions,
} from "./returns.ts";

const STATUSES: readonly ReturnStatus[] = ["RECEIVED", "DISPOSED"];
const DISPOSITIONS: readonly ReturnDisposition[] = ["GOOD", "SCRAP", "REPAIR"];

export interface ReturnsPanelProps {
  warehouses: Warehouse[];
}

export default function ReturnsPanel({ warehouses }: ReturnsPanelProps) {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [filterStatus, setFilterStatus] = useState<ReturnStatus | "">("");
  const [filterWarehouseId, setFilterWarehouseId] = useState("");
  const [disposeId, setDisposeId] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Record<string, ReturnDisposition>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const returns = useQuery({
    queryKey: ["returns", filterStatus, filterWarehouseId],
    queryFn: () =>
      api.inbound.returns.list({
        ...(filterStatus ? { status: filterStatus } : {}),
        ...(filterWarehouseId ? { warehouseId: filterWarehouseId } : {}),
      }),
  });
  const customers = useQuery({
    queryKey: ["customers", "returns"],
    queryFn: () => api.mdm.listCustomers({ page: 1, pageSize: 200 }),
  });
  const detail = useQuery({
    queryKey: ["return", disposeId],
    queryFn: () => api.inbound.returns.get(disposeId!),
    enabled: disposeId !== null,
  });

  useEffect(() => {
    if (!detail.data) return;
    setDecisions(defaultDispositions(detail.data.lines));
  }, [detail.data?.id]);

  const warehouseNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const warehouse of warehouses) map.set(warehouse.id, warehouse.name);
    return map;
  }, [warehouses]);
  const customerNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const customer of customers.data?.items ?? []) map.set(customer.id, customer.name);
    return map;
  }, [customers.data]);

  const dispose = useMutation({
    mutationFn: () => {
      const lines = detail.data?.lines ?? [];
      const input = buildDisposeInput(lines, decisions);
      if (!input) throw new Error("disposition is incomplete");
      return api.inbound.returns.dispose(disposeId!, input);
    },
    onSuccess: async () => {
      setDisposeId(null);
      setNotice("warehouse.returns.disposedNotice");
      await queryClient.invalidateQueries({ queryKey: ["returns"] });
      await queryClient.invalidateQueries({ queryKey: ["stock"] });
    },
  });

  const rows = returns.data?.items ?? [];

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={1.5}>
            <Typography variant="subtitle2">{t("warehouse.returns.title")}</Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
              <TextField
                select
                size="small"
                label={t("warehouse.returns.filterStatus")}
                value={filterStatus}
                onChange={(event) => setFilterStatus(event.target.value as ReturnStatus | "")}
                sx={{ minWidth: 180 }}
              >
                <MenuItem value="">{t("warehouse.returns.allStatuses")}</MenuItem>
                {STATUSES.map((status) => (
                  <MenuItem key={status} value={status}>
                    {t(`warehouse.returns.status.${status}`)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label={t("warehouse.warehouse")}
                value={filterWarehouseId}
                onChange={(event) => setFilterWarehouseId(event.target.value)}
                sx={{ minWidth: 200 }}
              >
                <MenuItem value="">{t("warehouse.locations.allWarehouses")}</MenuItem>
                {warehouses.map((warehouse) => (
                  <MenuItem key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>

            {returns.isError ? (
              isForbidden(returns.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={returns.error} />
              )
            ) : returns.isLoading ? (
              <LoadingBlock height={120} />
            ) : rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("warehouse.returns.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1}>
                {rows.map((receipt) => (
                  <Stack
                    key={receipt.id}
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", sm: "center" }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {receipt.returnNo}
                      </Typography>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={receipt.status === "DISPOSED" ? "success" : "info"}
                        label={t(`warehouse.returns.status.${receipt.status}`)}
                      />
                      <Typography variant="body2">
                        {receipt.originalOrderNo ?? "-"}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {receipt.customerId
                          ? (customerNames.get(receipt.customerId) ?? receipt.customerId)
                          : "-"}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {warehouseNames.get(receipt.warehouseId) ?? receipt.warehouseId}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("warehouse.returns.lineCount", { count: receipt.lineCount })}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("warehouse.returns.units", { count: receipt.totalQuantity })}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatDateTime(receipt.createdAt, { locale: i18n.language })}
                      </Typography>
                    </Stack>
                    {canWrite && canDisposeReturn(receipt.status) ? (
                      <Button size="small" onClick={() => setDisposeId(receipt.id)}>
                        {t("warehouse.returns.dispose")}
                      </Button>
                    ) : null}
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Dialog open={disposeId !== null} onClose={() => setDisposeId(null)} fullWidth maxWidth="md">
        <DialogTitle>{t("warehouse.returns.disposeTitle")}</DialogTitle>
        <DialogContent>
          {detail.isError ? (
            isForbidden(detail.error) ? (
              <Alert severity="warning">{t("common.noPermission")}</Alert>
            ) : (
              <ErrorBlock error={detail.error} />
            )
          ) : detail.isLoading || !detail.data ? (
            <LoadingBlock height={160} />
          ) : (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="subtitle2">{detail.data.returnNo}</Typography>
              <Stack divider={<Divider />} spacing={1}>
                {detail.data.lines.map((line) => (
                  <Stack
                    key={line.id}
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    alignItems={{ xs: "stretch", sm: "center" }}
                    justifyContent="space-between"
                  >
                    <Stack sx={{ minWidth: 0 }}>
                      <Typography variant="body2">
                        {line.itemName}
                        {line.batch ? ` / ${line.batch}` : ""}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("warehouse.returns.units", { count: line.quantity })}
                      </Typography>
                    </Stack>
                    <TextField
                      select
                      size="small"
                      label={t("warehouse.returns.disposition")}
                      value={decisions[line.id] ?? "GOOD"}
                      onChange={(event) =>
                        setDecisions((current) => ({
                          ...current,
                          [line.id]: event.target.value as ReturnDisposition,
                        }))
                      }
                      sx={{ width: 180 }}
                    >
                      {DISPOSITIONS.map((disposition) => (
                        <MenuItem key={disposition} value={disposition}>
                          {t(`warehouse.returns.dispositionValues.${disposition}`)}
                        </MenuItem>
                      ))}
                    </TextField>
                  </Stack>
                ))}
              </Stack>
              {dispose.isError ? <ErrorBlock error={dispose.error} /> : null}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDisposeId(null)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!detail.data || dispose.isPending}
            onClick={() => dispose.mutate()}
          >
            {t("warehouse.returns.submit")}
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
