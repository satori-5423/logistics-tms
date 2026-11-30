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
import type { AsnStatus, CreateAsnInput } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import { canReceiveAsn, findScannableLine, parseReceiveQuantity } from "./asns.ts";
import CreateAsnDialog from "./CreateAsnDialog.tsx";

const STATUS_COLOR: Record<AsnStatus, "default" | "warning" | "success"> = {
  EXPECTED: "default",
  PARTIAL: "warning",
  RECEIVED: "success",
  CANCELLED: "default",
};

const ASN_STATUSES: readonly AsnStatus[] = ["EXPECTED", "PARTIAL", "RECEIVED", "CANCELLED"];

function AsnStatusChip({ status }: { status: AsnStatus }) {
  const { t } = useTranslation();
  return (
    <Chip
      size="small"
      variant="outlined"
      color={STATUS_COLOR[status]}
      label={t(`warehouse.asns.status.${status}`)}
    />
  );
}

export interface AsnPanelProps {
  warehouses: Warehouse[];
}

export default function AsnPanel({ warehouses }: AsnPanelProps) {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "warehouse:write");

  const [filterWarehouseId, setFilterWarehouseId] = useState("");
  const [filterStatus, setFilterStatus] = useState<AsnStatus | "">("");
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [scan, setScan] = useState("");
  const [scanError, setScanError] = useState<"notFound" | "full" | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const asns = useQuery({
    queryKey: ["asns", filterWarehouseId, filterStatus],
    queryFn: () =>
      api.inbound.asns.list({
        ...(filterWarehouseId ? { warehouseId: filterWarehouseId } : {}),
        ...(filterStatus ? { status: filterStatus } : {}),
      }),
  });
  const detail = useQuery({
    queryKey: ["asn", receiveId],
    queryFn: () => api.inbound.asns.get(receiveId!),
    enabled: receiveId !== null,
  });
  const items = useQuery({
    queryKey: ["items", "asn-scan"],
    queryFn: () => api.mdm.listItems({ page: 1, pageSize: 200 }),
    enabled: receiveId !== null || createOpen,
  });

  const warehouseNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const warehouse of warehouses) map.set(warehouse.id, warehouse.name);
    return map;
  }, [warehouses]);

  useEffect(() => {
    if (!detail.data) return;
    const next: Record<string, string> = {};
    for (const line of detail.data.lines) next[line.id] = "";
    setDrafts(next);
    setScan("");
    setScanError(null);
  }, [detail.data?.id]);

  const rows = asns.data?.items ?? [];

  const draftQuantities = useMemo(() => {
    const map: Record<string, number> = {};
    for (const line of detail.data?.lines ?? []) {
      const parsed = parseReceiveQuantity(drafts[line.id] ?? "", line.remainingQuantity);
      map[line.id] = parsed ?? 0;
    }
    return map;
  }, [detail.data, drafts]);

  const invalidLines = (detail.data?.lines ?? []).filter((line) => {
    const raw = (drafts[line.id] ?? "").trim();
    return raw !== "" && parseReceiveQuantity(raw, line.remainingQuantity) === null;
  });

  const create = useMutation({
    mutationFn: (input: CreateAsnInput) => api.inbound.asns.create(input),
    onSuccess: async () => {
      setCreateOpen(false);
      setNotice("warehouse.asns.createdNotice");
      await queryClient.invalidateQueries({ queryKey: ["asns"] });
    },
  });

  const receive = useMutation({
    mutationFn: () => {
      const lines = (detail.data?.lines ?? [])
        .map((line) => ({ lineId: line.id, quantity: draftQuantities[line.id] ?? 0 }))
        .filter((line) => line.quantity > 0);
      return api.inbound.asns.receive(receiveId!, { lines });
    },
    onSuccess: async (asn) => {
      setReceiveId(null);
      setNotice(
        asn.status === "RECEIVED" ? "warehouse.asns.receivedNotice" : "warehouse.asns.partialNotice",
      );
      await queryClient.invalidateQueries({ queryKey: ["asns"] });
      await queryClient.invalidateQueries({ queryKey: ["stock"] });
    },
  });

  function applyScan() {
    if (!detail.data) return;
    const result = findScannableLine(
      detail.data.lines,
      items.data?.items ?? [],
      scan,
      draftQuantities,
    );
    if (!result.ok) {
      setScanError(result.reason);
      return;
    }
    const line = result.line;
    const next = Math.min((draftQuantities[line.id] ?? 0) + 1, line.remainingQuantity);
    setDrafts((current) => ({ ...current, [line.id]: String(next) }));
    setScan("");
    setScanError(null);
  }

  const canSubmit = receiveId !== null && invalidLines.length === 0 && Object.values(draftQuantities).some((quantity) => quantity > 0);

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={1.5}>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              spacing={1}
              flexWrap="wrap"
              useFlexGap
            >
              <Typography variant="subtitle2">{t("warehouse.asns.title")}</Typography>
              {canWrite ? (
                <Button
                  size="small"
                  startIcon={<AddIcon />}
                  onClick={() => {
                    create.reset();
                    setCreateOpen(true);
                  }}
                >
                  {t("warehouse.asns.new")}
                </Button>
              ) : null}
            </Stack>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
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
              <TextField
                select
                size="small"
                label={t("warehouse.asns.filterStatus")}
                value={filterStatus}
                onChange={(event) => setFilterStatus(event.target.value as AsnStatus | "")}
                sx={{ minWidth: 180 }}
              >
                <MenuItem value="">{t("warehouse.asns.allStatuses")}</MenuItem>
                {ASN_STATUSES.map((status) => (
                  <MenuItem key={status} value={status}>
                    {t(`warehouse.asns.status.${status}`)}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>

            {asns.isError ? (
              isForbidden(asns.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={asns.error} />
              )
            ) : asns.isLoading ? (
              <LoadingBlock height={120} />
            ) : rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("warehouse.asns.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1}>
                {rows.map((asn) => (
                  <Stack
                    key={asn.id}
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", sm: "center" }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {asn.asnNo}
                      </Typography>
                      <AsnStatusChip status={asn.status} />
                      <Typography variant="body2">{asn.supplierName}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {warehouseNames.get(asn.warehouseId) ?? asn.warehouseId}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatDateTime(asn.expectedAt, { locale: i18n.language })}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {t("warehouse.asns.progress", {
                          received: asn.receivedQuantity,
                          total: asn.totalQuantity,
                        })}
                      </Typography>
                    </Stack>
                    {canWrite && canReceiveAsn(asn.status) ? (
                      <Button size="small" onClick={() => setReceiveId(asn.id)}>
                        {t("warehouse.asns.receive")}
                      </Button>
                    ) : null}
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Dialog open={receiveId !== null} onClose={() => setReceiveId(null)} fullWidth maxWidth="md">
        <DialogTitle>{t("warehouse.asns.receiveTitle")}</DialogTitle>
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
                <Typography variant="subtitle2">{detail.data.asnNo}</Typography>
                <AsnStatusChip status={detail.data.status} />
                <Typography variant="body2" color="text.secondary">
                  {detail.data.supplierName}
                </Typography>
              </Stack>

              <TextField
                label={t("warehouse.asns.scan")}
                value={scan}
                onChange={(event) => {
                  setScan(event.target.value);
                  setScanError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyScan();
                  }
                }}
                helperText={
                  scanError
                    ? t(`warehouse.asns.scanError.${scanError}`)
                    : t("warehouse.asns.scanHint")
                }
                error={scanError !== null}
                fullWidth
              />

              <Stack divider={<Divider />} spacing={1}>
                {detail.data.lines.map((line) => {
                  const raw = drafts[line.id] ?? "";
                  const parsed = parseReceiveQuantity(raw, line.remainingQuantity);
                  const invalid = raw.trim() !== "" && parsed === null;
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
                        <Typography variant="caption" color="text.secondary">
                          {t("warehouse.asns.lineProgress", {
                            ordered: line.quantity,
                            received: line.receivedQuantity,
                            remaining: line.remainingQuantity,
                          })}
                        </Typography>
                      </Stack>
                      <TextField
                        size="small"
                        type="number"
                        label={t("warehouse.quantity")}
                        value={raw}
                        onChange={(event) =>
                          setDrafts((current) => ({ ...current, [line.id]: event.target.value }))
                        }
                        error={invalid}
                        helperText={invalid ? t("warehouse.asns.invalidQuantity") : undefined}
                        disabled={line.remainingQuantity <= 0}
                        sx={{ width: 150 }}
                      />
                    </Stack>
                  );
                })}
              </Stack>

              {receive.isError ? <ErrorBlock error={receive.error} /> : null}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReceiveId(null)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!canSubmit || receive.isPending}
            onClick={() => receive.mutate()}
          >
            {t("warehouse.asns.submit")}
          </Button>
        </DialogActions>
      </Dialog>

      <CreateAsnDialog
        open={createOpen}
        warehouses={warehouses}
        items={items.data?.items ?? []}
        pending={create.isPending}
        error={createOpen ? create.error : undefined}
        onClose={() => setCreateOpen(false)}
        onSubmit={(input) => create.mutate(input)}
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
