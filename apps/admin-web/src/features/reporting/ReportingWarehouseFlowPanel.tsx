import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import WarehouseFlowTables from "./WarehouseFlowTables.tsx";
import {
  defaultReportingPeriod,
  isForbidden,
  validateReportingRange,
  type ReportingRangeError,
} from "./report.ts";

interface PeriodDraft {
  from: string;
  to: string;
}

export default function ReportingWarehouseFlowPanel() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const defaults = defaultReportingPeriod();
  const [draft, setDraft] = useState<PeriodDraft>(defaults);
  const [filters, setFilters] = useState<PeriodDraft>(defaults);
  const [warehouseId, setWarehouseId] = useState("");
  const [rangeError, setRangeError] = useState<ReportingRangeError | null>(null);

  const flow = useQuery({
    queryKey: ["reporting", "warehouseFlow", { ...filters, warehouseId }],
    queryFn: () =>
      api.inbound.warehouseFlow({
        ...filters,
        ...(warehouseId ? { warehouseId } : {}),
      }),
    placeholderData: keepPreviousData,
  });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.mdm.listWarehouses() });

  const rows = flow.data?.rows ?? [];
  const dwell = flow.data?.dwell ?? [];
  const hasData = rows.length > 0 || dwell.length > 0;

  function apply(): void {
    const error = validateReportingRange(draft.from, draft.to);
    setRangeError(error);
    if (error) return;
    setFilters({ ...draft });
  }

  function reset(): void {
    const period = defaultReportingPeriod();
    setDraft(period);
    setFilters(period);
    setWarehouseId("");
    setRangeError(null);
  }

  return (
    <Stack spacing={2}>
      <Card sx={{ p: 2 }}>
        <Stack
          component="form"
          spacing={1.5}
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <TextField
              type="date"
              size="small"
              label={t("reporting.from")}
              value={draft.from}
              onChange={(event) => {
                setDraft((current) => ({ ...current, from: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "fromInvalid"}
              helperText={
                rangeError === "fromInvalid" ? t("reporting.errors.fromInvalid") : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              type="date"
              size="small"
              label={t("reporting.to")}
              value={draft.to}
              onChange={(event) => {
                setDraft((current) => ({ ...current, to: event.target.value }));
                setRangeError(null);
              }}
              error={rangeError === "toInvalid" || rangeError === "rangeInvalid"}
              helperText={
                rangeError === "rangeInvalid"
                  ? t("reporting.errors.rangeInvalid")
                  : rangeError === "toInvalid"
                    ? t("reporting.errors.toInvalid")
                    : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              select
              size="small"
              label={t("reporting.warehouse")}
              value={warehouseId}
              onChange={(event) => setWarehouseId(event.target.value)}
              sx={{ minWidth: 200 }}
            >
              <MenuItem value="">{t("reporting.allWarehouses")}</MenuItem>
              {(warehouses.data?.items ?? []).map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <Button type="submit" variant="contained">
              {t("reporting.search")}
            </Button>
            <Button onClick={reset}>{t("reporting.reset")}</Button>
          </Stack>
        </Stack>
      </Card>

      {flow.isFetching && !flow.isLoading ? <LinearProgress /> : null}
      {flow.isError ? (
        isForbidden(flow.error) ? (
          <Alert severity="warning">{t("reporting.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={flow.error} />
        )
      ) : flow.isLoading ? (
        <LoadingBlock />
      ) : !hasData ? (
        <EmptyState title={t("reporting.empty")} description={t("reporting.emptyHint")} />
      ) : (
        <WarehouseFlowTables
          rows={rows}
          dwell={dwell}
          warehouses={warehouses.data?.items ?? []}
        />
      )}
    </Stack>
  );
}
