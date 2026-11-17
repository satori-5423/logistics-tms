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
import type { CycleCountStatus, CycleCountSummary } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import {
  canApproveCount,
  canCancelCount,
  canEditCount,
  canSubmitCount,
  differenceLabel,
} from "./cycle-counts.ts";

const STATUS_COLOR: Record<CycleCountStatus, "default" | "info" | "warning" | "success"> = {
  DRAFT: "default",
  COUNTING: "info",
  REVIEW: "warning",
  COMPLETED: "success",
  CANCELLED: "default",
};

function CycleCountStatusChip({ status }: { status: CycleCountStatus }) {
  const { t } = useTranslation();
  return (
    <Chip
      size="small"
      variant="outlined"
      color={STATUS_COLOR[status]}
      label={t(`warehouse.cycleCounts.status.${status}`)}
    />
  );
}

export default function CycleCountsPanel() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [createOpen, setCreateOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [itemIds, setItemIds] = useState<string[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const counts = useQuery({
    queryKey: ["cycle-counts"],
    queryFn: () => api.cycleCounts.list(),
  });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.mdm.listWarehouses() });
  const items = useQuery({
    queryKey: ["items", "cycle-count"],
    queryFn: () => api.mdm.listItems({ page: 1, pageSize: 200 }),
    enabled: createOpen,
  });
  const detail = useQuery({
    queryKey: ["cycle-count", detailId],
    queryFn: () => api.cycleCounts.get(detailId!),
    enabled: detailId !== null,
  });

  const warehouseNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const warehouse of warehouses.data?.items ?? []) map.set(warehouse.id, warehouse.name);
    return map;
  }, [warehouses.data]);

  useEffect(() => {
    if (!detail.data) return;
    const next: Record<string, string> = {};
    for (const line of detail.data.lines) {
      next[line.id] = line.countedQty === null ? "" : String(line.countedQty);
    }
    setDrafts(next);
  }, [detail.data?.id]);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["cycle-counts"] });
    void queryClient.invalidateQueries({ queryKey: ["cycle-count", detailId] });
    void queryClient.invalidateQueries({ queryKey: ["stock"] });
  }

  const create = useMutation({
    mutationFn: () =>
      api.cycleCounts.create({
        warehouseId,
        ...(itemIds.length > 0 ? { itemIds } : {}),
      }),
    onSuccess: async (count) => {
      setCreateOpen(false);
      setWarehouseId("");
      setItemIds([]);
      setDetailId(count.id);
      setNotice("warehouse.cycleCounts.created");
      await refresh();
    },
  });

  const saveLine = useMutation({
    mutationFn: ({ lineId, quantity }: { lineId: string; quantity: number }) =>
      api.cycleCounts.updateLine(detailId!, lineId, { countedQuantity: quantity }),
    onSuccess: async () => {
      setNotice("warehouse.cycleCounts.updated");
      await refresh();
    },
  });

  const submit = useMutation({
    mutationFn: () => api.cycleCounts.submit(detailId!),
    onSuccess: async () => {
      setNotice("warehouse.cycleCounts.submitted");
      await refresh();
    },
  });

  const approve = useMutation({
    mutationFn: () => api.cycleCounts.approve(detailId!),
    onSuccess: async () => {
      setNotice("warehouse.cycleCounts.approved");
      await refresh();
    },
  });

  const cancel = useMutation({
    mutationFn: () => api.cycleCounts.cancel(detailId!),
    onSuccess: async () => {
      setNotice("warehouse.cycleCounts.cancelled");
      await refresh();
    },
  });

  const actionError = saveLine.error ?? submit.error ?? approve.error ?? cancel.error ?? create.error;
  const rows: CycleCountSummary[] = counts.data?.items ?? [];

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
            <Typography variant="subtitle2">{t("warehouse.cycleCounts.title")}</Typography>
            {canWrite ? (
              <Button size="small" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>
                {t("warehouse.cycleCounts.new")}
              </Button>
            ) : null}
          </Stack>

          {counts.isError ? (
            isForbidden(counts.error) ? (
              <Alert severity="warning">{t("common.noPermission")}</Alert>
            ) : (
              <ErrorBlock error={counts.error} />
            )
          ) : counts.isLoading ? (
            <LoadingBlock height={120} />
          ) : rows.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("warehouse.cycleCounts.empty")}
            </Typography>
          ) : (
            <Stack divider={<Divider />} spacing={1}>
              {rows.map((count) => (
                <Stack
                  key={count.id}
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  justifyContent="space-between"
                  alignItems={{ xs: "flex-start", sm: "center" }}
                >
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <CycleCountStatusChip status={count.status} />
                    <Typography variant="body2">
                      {t("warehouse.cycleCounts.progress", {
                        counted: count.countedLines,
                        total: count.lineCount,
                      })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {warehouseNames.get(count.warehouseId) ?? count.warehouseId}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatDateTime(count.createdAt, { locale: i18n.language })}
                    </Typography>
                  </Stack>
                  <Button size="small" onClick={() => setDetailId(count.id)}>
                    {t("warehouse.cycleCounts.open")}
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t("warehouse.cycleCounts.createTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label={t("warehouse.warehouse")}
              value={warehouseId}
              onChange={(event) => setWarehouseId(event.target.value)}
              required
              fullWidth
            >
              {(warehouses.data?.items ?? []).map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("warehouse.cycleCounts.items")}
              SelectProps={{ multiple: true }}
              value={itemIds}
              onChange={(event) => setItemIds(event.target.value as unknown as string[])}
              helperText={t("warehouse.cycleCounts.itemsHint")}
              fullWidth
            >
              {(items.data?.items ?? []).map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {item.sku} - {item.name}
                </MenuItem>
              ))}
            </TextField>
            {create.isError ? <ErrorBlock error={create.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!warehouseId || create.isPending}
            onClick={() => create.mutate()}
          >
            {t("warehouse.cycleCounts.create")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={detailId !== null} onClose={() => setDetailId(null)} fullWidth maxWidth="md">
        <DialogTitle>{t("warehouse.cycleCounts.detailTitle")}</DialogTitle>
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
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <CycleCountStatusChip status={detail.data.status} />
                <Typography variant="body2">
                  {t("warehouse.cycleCounts.progress", {
                    counted: detail.data.countedLines,
                    total: detail.data.lineCount,
                  })}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {warehouseNames.get(detail.data.warehouseId) ?? detail.data.warehouseId}
                </Typography>
              </Stack>

              {detail.data.lines.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("warehouse.cycleCounts.noLines")}
                </Typography>
              ) : (
                <Stack divider={<Divider />} spacing={1}>
                  {detail.data.lines.map((line) => {
                    const draft = drafts[line.id] ?? "";
                    const parsed = draft === "" ? null : Number(draft);
                    const valid = parsed !== null && Number.isInteger(parsed) && parsed >= 0;
                    return (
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
                          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                            <Typography variant="caption" color="text.secondary">
                              {t("warehouse.cycleCounts.expected")}: {line.expectedQty}
                            </Typography>
                            {line.countedQty !== null ? (
                              <Typography variant="caption" color="text.secondary">
                                {t("warehouse.cycleCounts.difference")}:{" "}
                                {differenceLabel(line.expectedQty, line.countedQty)}
                              </Typography>
                            ) : null}
                          </Stack>
                        </Stack>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <TextField
                            size="small"
                            type="number"
                            label={t("warehouse.cycleCounts.counted")}
                            value={draft}
                            disabled={!canEditCount(detail.data) || !canWrite}
                            onChange={(event) =>
                              setDrafts((current) => ({ ...current, [line.id]: event.target.value }))
                            }
                            sx={{ width: 130 }}
                          />
                          {canWrite && canEditCount(detail.data) ? (
                            <Button
                              size="small"
                              disabled={!valid || saveLine.isPending}
                              onClick={() => saveLine.mutate({ lineId: line.id, quantity: parsed! })}
                            >
                              {t("warehouse.cycleCounts.save")}
                            </Button>
                          ) : null}
                        </Stack>
                      </Stack>
                    );
                  })}
                </Stack>
              )}

              {actionError ? <ErrorBlock error={actionError} /> : null}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: "wrap", gap: 1 }}>
          <Button onClick={() => setDetailId(null)}>{t("actions.cancel")}</Button>
          {detail.data && canWrite ? (
            <>
              {canCancelCount(detail.data) ? (
                <Button color="error" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                  {t("warehouse.cycleCounts.cancel")}
                </Button>
              ) : null}
              {canApproveCount(detail.data) ? (
                <Button variant="contained" disabled={approve.isPending} onClick={() => approve.mutate()}>
                  {t("warehouse.cycleCounts.approve")}
                </Button>
              ) : null}
              {canSubmitCount(detail.data) ? (
                <Button variant="contained" disabled={submit.isPending} onClick={() => submit.mutate()}>
                  {t("warehouse.cycleCounts.submit")}
                </Button>
              ) : null}
            </>
          ) : null}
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
