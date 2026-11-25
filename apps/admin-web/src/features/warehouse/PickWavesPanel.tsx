import { useState } from "react";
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
import type { PickWaveStatus } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import CreatePickWaveDialog from "./CreatePickWaveDialog.tsx";
import PickWaveDetailDialog from "./PickWaveDetailDialog.tsx";
import {
  PICK_WAVE_STATUSES,
  pickWaveStatusColor,
  type PickWaveAction,
} from "./pickwaves.ts";

const ACTION_LABELS: Record<PickWaveAction, string> = {
  start: "warehouse.pickWaves.start",
  complete: "warehouse.pickWaves.complete",
  cancel: "warehouse.pickWaves.cancel",
};

const ACTION_CONFIRM_KEYS: Record<PickWaveAction, string> = {
  start: "warehouse.pickWaves.confirmStart",
  complete: "warehouse.pickWaves.confirmComplete",
  cancel: "warehouse.pickWaves.confirmCancel",
};

const ACTION_NOTICE_KEYS: Record<PickWaveAction, string> = {
  start: "warehouse.pickWaves.startNotice",
  complete: "warehouse.pickWaves.completeNotice",
  cancel: "warehouse.pickWaves.cancelNotice",
};

export interface PickWavesPanelProps {
  warehouses: Warehouse[];
}

/** Pick wave list, creation from CREATED shipments, detail and status transitions. */
export default function PickWavesPanel({ warehouses }: PickWavesPanelProps) {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [statusFilter, setStatusFilter] = useState<PickWaveStatus | "">("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PickWaveAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const warehouseNames = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));

  const waves = useQuery({
    queryKey: ["pick-waves", { status: statusFilter, warehouseId: warehouseFilter }],
    queryFn: () =>
      api.pickWaves.list({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
      }),
  });

  const detail = useQuery({
    queryKey: ["pick-waves", selectedId],
    queryFn: () => api.pickWaves.get(selectedId!),
    enabled: selectedId !== null,
  });

  const shipments = useQuery({
    queryKey: ["shipments"],
    queryFn: () => api.shipments.list(),
    enabled: createOpen,
  });

  const create = useMutation({
    mutationFn: (input: { warehouseId: string; shipmentIds: string[] }) => api.pickWaves.create(input),
    onSuccess: async () => {
      setCreateOpen(false);
      setNotice("warehouse.pickWaves.createdNotice");
      await queryClient.invalidateQueries({ queryKey: ["pick-waves"] });
    },
  });

  const action = useMutation({
    mutationFn: (kind: PickWaveAction) => {
      if (!selectedId) throw new Error("no pick wave selected");
      if (kind === "start") return api.pickWaves.start(selectedId);
      if (kind === "complete") return api.pickWaves.complete(selectedId);
      return api.pickWaves.cancel(selectedId);
    },
    onSuccess: async (_result, kind) => {
      setConfirmAction(null);
      setNotice(ACTION_NOTICE_KEYS[kind]);
      await queryClient.invalidateQueries({ queryKey: ["pick-waves"] });
    },
  });

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              spacing={1}
              flexWrap="wrap"
              useFlexGap
            >
              <Typography variant="subtitle2">{t("warehouse.pickWaves.title")}</Typography>
              {canWrite ? (
                <Button
                  size="small"
                  startIcon={<AddIcon />}
                  onClick={() => {
                    create.reset();
                    setCreateOpen(true);
                  }}
                >
                  {t("warehouse.pickWaves.new")}
                </Button>
              ) : null}
            </Stack>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField
                select
                size="small"
                label={t("warehouse.pickWaves.filterStatus")}
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as PickWaveStatus | "")}
                sx={{ minWidth: 180 }}
              >
                <MenuItem value="">{t("warehouse.pickWaves.allStatuses")}</MenuItem>
                {PICK_WAVE_STATUSES.map((status) => (
                  <MenuItem key={status} value={status}>
                    {t(`warehouse.pickWaves.status.${status}`)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label={t("warehouse.warehouse")}
                value={warehouseFilter}
                onChange={(event) => setWarehouseFilter(event.target.value)}
                sx={{ minWidth: 220 }}
              >
                <MenuItem value="">{t("warehouse.locations.allWarehouses")}</MenuItem>
                {warehouses.map((warehouse) => (
                  <MenuItem key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>

            {waves.isError ? (
              isForbidden(waves.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={waves.error} />
              )
            ) : waves.isLoading ? (
              <LoadingBlock height={120} />
            ) : (waves.data?.items.length ?? 0) === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("warehouse.pickWaves.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1}>
                {(waves.data?.items ?? []).map((wave) => (
                  <Stack
                    key={wave.id}
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", sm: "center" }}
                  >
                    <Stack spacing={0.5}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Chip
                          size="small"
                          color={pickWaveStatusColor(wave.status)}
                          label={t(`warehouse.pickWaves.status.${wave.status}`)}
                        />
                        <Typography variant="body2">
                          {warehouseNames.get(wave.warehouseId) ?? wave.warehouseId}
                        </Typography>
                        <Typography variant="body2">
                          {t("warehouse.pickWaves.shipmentCount", { count: wave.shipmentCount })}
                        </Typography>
                      </Stack>
                      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                        <Typography variant="caption" color="text.secondary">
                          {t("warehouse.pickWaves.created")}:{" "}
                          {formatDateTime(wave.createdAt, { locale: i18n.language })}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("warehouse.pickWaves.started")}:{" "}
                          {wave.startedAt
                            ? formatDateTime(wave.startedAt, { locale: i18n.language })
                            : "-"}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("warehouse.pickWaves.completed")}:{" "}
                          {wave.completedAt
                            ? formatDateTime(wave.completedAt, { locale: i18n.language })
                            : "-"}
                        </Typography>
                      </Stack>
                    </Stack>
                    <Button size="small" onClick={() => setSelectedId(wave.id)}>
                      {t("warehouse.pickWaves.details")}
                    </Button>
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      <CreatePickWaveDialog
        open={createOpen}
        warehouses={warehouses}
        shipments={shipments.data?.items ?? []}
        loading={shipments.isLoading}
        shipmentsError={shipments.error}
        createError={create.error}
        pending={create.isPending}
        onClose={() => setCreateOpen(false)}
        onSubmit={(input) => create.mutate(input)}
      />

      <PickWaveDetailDialog
        open={selectedId !== null}
        wave={detail.data ?? null}
        warehouseName={
          detail.data ? (warehouseNames.get(detail.data.warehouseId) ?? detail.data.warehouseId) : ""
        }
        loading={detail.isLoading}
        error={detail.error}
        busy={action.isPending}
        canWrite={canWrite}
        onClose={() => setSelectedId(null)}
        onAction={(kind) => {
          action.reset();
          setConfirmAction(kind);
        }}
      />

      <Dialog
        open={confirmAction !== null}
        onClose={() => {
          if (!action.isPending) setConfirmAction(null);
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>{t("warehouse.pickWaves.confirmTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <Typography>
              {confirmAction
                ? t(ACTION_CONFIRM_KEYS[confirmAction], {
                    count: detail.data?.shipmentCount ?? 0,
                  })
                : null}
            </Typography>
            {action.isError ? <ErrorBlock error={action.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmAction(null)} disabled={action.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            variant="contained"
            color={confirmAction === "cancel" ? "error" : "primary"}
            disabled={action.isPending}
            onClick={() => {
              if (confirmAction) action.mutate(confirmAction);
            }}
          >
            {confirmAction ? t(ACTION_LABELS[confirmAction]) : null}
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
