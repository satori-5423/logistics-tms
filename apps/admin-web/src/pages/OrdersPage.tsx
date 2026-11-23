import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import RefreshIcon from "@mui/icons-material/Refresh";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import type { GridRowSelectionModel } from "@mui/x-data-grid";
import type { Order, OrderStatus } from "@logistics/contracts";
import { Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import { LoadingBlock } from "../components.tsx";
import ApiErrorAlert from "../features/orders/ApiErrorAlert.tsx";
import CancelOrderDialog, { type CancelTarget } from "../features/orders/CancelOrderDialog.tsx";
import OrdersGrid from "../features/orders/OrdersGrid.tsx";
import {
  clampPage,
  errorCodeOf,
  errorMessageOf,
  hasActiveFilters,
  isForbidden,
  normalizeSearchTerm,
  ORDER_STATUSES,
  partitionForBatch,
  summarizeAllocation,
  summarizeBatch,
  toOrdersListQuery,
  type AllocationSummary,
  type BatchAction,
  type BatchOutcome,
  type BatchSummary,
  type OrderAction,
} from "../features/orders/lib.ts";

interface LineDraft {
  itemId: string;
  quantity: number;
}

const ACTION_NOTICE_KEYS: Record<OrderAction, string> = {
  allocate: "orders.allocatedNotice",
  ship: "orders.shippedNotice",
  cancel: "orders.cancelledNotice",
  approve: "orders.approvedNotice",
};

const BATCH_CONFIRM_KEYS: Record<BatchAction, string> = {
  allocate: "orders.batchConfirmAllocate",
  cancel: "orders.batchConfirmCancel",
};

const BATCH_LABEL_KEYS: Record<BatchAction, string> = {
  allocate: "orders.batchAllocate",
  cancel: "orders.batchCancel",
};

export default function OrdersPage() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [status, setStatus] = useState<OrderStatus | "">("");
  const [filterCustomerId, setFilterCustomerId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<Map<string, Order>>(new Map());
  const [confirmAction, setConfirmAction] = useState<BatchAction | null>(null);
  const [batchResult, setBatchResult] = useState<BatchSummary | null>(null);
  const [allocationResult, setAllocationResult] = useState<AllocationSummary | null>(null);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [cancelTarget, setCancelTarget] = useState<CancelTarget | null>(null);
  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([{ itemId: "", quantity: 1 }]);

  const filters = { status, customerId: filterCustomerId, q: searchTerm };
  const orders = useQuery({
    queryKey: ["orders", { ...filters, page, pageSize }],
    queryFn: () => api.orders.list(toOrdersListQuery(filters, page, pageSize)),
    placeholderData: keepPreviousData,
  });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api.mdm.listCustomers() });
  const warehouses = useQuery({
    queryKey: ["warehouses"],
    queryFn: () => api.mdm.listWarehouses(),
    enabled: open,
  });
  const items = useQuery({ queryKey: ["items"], queryFn: () => api.mdm.listItems(), enabled: open });

  const rows = orders.data?.items ?? [];
  const total = orders.data?.total ?? 0;
  const canWrite = hasPermission(principal, "orders:write");

  useEffect(() => {
    if (!orders.data) return;
    const clamped = clampPage(page, orders.data.total, pageSize);
    if (clamped !== page) setPage(clamped);
  }, [orders.data, page, pageSize]);

  const selectionModel: GridRowSelectionModel = useMemo(
    () => ({ type: "include", ids: new Set(selected.keys()) }),
    [selected],
  );

  const selectedOrders = useMemo(() => Array.from(selected.values()), [selected]);
  const allocateSelection = useMemo(() => partitionForBatch(selectedOrders, "allocate"), [selectedOrders]);
  const cancelSelection = useMemo(() => partitionForBatch(selectedOrders, "cancel"), [selectedOrders]);

  function handleSelectionChange(model: GridRowSelectionModel) {
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    setSelected((current) => {
      const next = new Map<string, Order>();
      for (const id of model.ids) {
        const key = String(id);
        const row = rowsById.get(key) ?? current.get(key);
        if (row) next.set(key, row);
      }
      return next;
    });
  }

  const create = useMutation({
    mutationFn: () =>
      api.orders.create({
        customerId,
        warehouseId,
        lines: lines.filter((line) => line.itemId).map((line) => ({ itemId: line.itemId, quantity: line.quantity })),
      }),
    onSuccess: async () => {
      setOpen(false);
      setLines([{ itemId: "", quantity: 1 }]);
      setNotice("orders.createdNotice");
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const action = useMutation({
    mutationFn: async ({ action: kind, id }: { action: OrderAction; id: string }): Promise<unknown> => {
      if (kind === "allocate") return api.orders.allocate(id);
      if (kind === "ship") return api.orders.ship(id);
      return api.orders.cancel(id);
    },
    onSuccess: async (_result, variables) => {
      setActionError(null);
      setCancelTarget(null);
      setNotice(ACTION_NOTICE_KEYS[variables.action]);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error) => {
      setActionError(error);
    },
  });

  const batch = useMutation({
    mutationFn: async ({ action: kind, orders: targets }: { action: BatchAction; orders: Order[] }) => {
      const outcomes: BatchOutcome[] = [];
      for (const order of targets) {
        try {
          if (kind === "allocate") await api.orders.allocate(order.id);
          else await api.orders.cancel(order.id);
          outcomes.push({ id: order.id, reference: order.reference, ok: true });
        } catch (error) {
          outcomes.push({
            id: order.id,
            reference: order.reference,
            ok: false,
            code: errorCodeOf(error),
            message: errorMessageOf(error),
          });
        }
      }
      return outcomes;
    },
    onSuccess: async (outcomes) => {
      setConfirmAction(null);
      setBatchResult(summarizeBatch(outcomes));
      const succeeded = new Set(outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.id));
      setSelected((current) => new Map([...current].filter(([id]) => !succeeded.has(id))));
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const allocation = useMutation({
    mutationFn: () => api.orders.allocateBatch(),
    onSuccess: async (result) => {
      setPriorityOpen(false);
      setAllocationResult(summarizeAllocation(result));
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  function resetFilters() {
    setStatus("");
    setFilterCustomerId("");
    setSearchInput("");
    setSearchTerm("");
    setPage(1);
    setSelected(new Map());
  }

  function applySearch() {
    setSearchTerm(normalizeSearchTerm(searchInput));
    setPage(1);
    setSelected(new Map());
  }

  function openOrder(order: Order) {
    void navigate({ to: "/orders/$orderId", params: { orderId: order.id } });
  }

  function startBatch(kind: BatchAction) {
    const partition = kind === "allocate" ? allocateSelection : cancelSelection;
    if (partition.eligible.length === 0) return;
    setBatchResult(null);
    setConfirmAction(kind);
  }

  function runBatch() {
    if (!confirmAction) return;
    const partition = confirmAction === "allocate" ? allocateSelection : cancelSelection;
    if (partition.eligible.length === 0) return;
    batch.mutate({ action: confirmAction, orders: partition.eligible });
  }

  const confirmPartition = confirmAction === "allocate" ? allocateSelection : cancelSelection;

  return (
    <Page
      title={t("orders.title")}
      subtitle={t("orders.subtitle")}
      actions={
        <Stack direction="row" spacing={1} flexWrap="wrap">
          <Button startIcon={<RefreshIcon />} onClick={() => void orders.refetch()} disabled={orders.isFetching}>
            {t("actions.refresh")}
          </Button>
          {canWrite ? (
            <Button
              variant="outlined"
              disabled={allocation.isPending}
              onClick={() => {
                allocation.reset();
                setAllocationResult(null);
                setPriorityOpen(true);
              }}
            >
              {t("orders.allocateByPriority")}
            </Button>
          ) : null}
          <Button variant="contained" startIcon={<AddIcon />} disabled={orders.isError} onClick={() => setOpen(true)}>
            {t("orders.newOrder")}
          </Button>
        </Stack>
      }
    >
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.5}
        alignItems={{ xs: "stretch", md: "center" }}
        sx={{ mb: 2 }}
      >
        <TextField
          select
          size="small"
          label={t("orders.filterStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as OrderStatus | "");
            setPage(1);
            setSelected(new Map());
          }}
          sx={{ minWidth: 180 }}
        >
          <MenuItem value="">{t("orders.allStatuses")}</MenuItem>
          {ORDER_STATUSES.map((value) => (
            <MenuItem key={value} value={value}>
              {t(`status.${value}`)}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label={t("orders.filterCustomer")}
          value={filterCustomerId}
          onChange={(event) => {
            setFilterCustomerId(event.target.value);
            setPage(1);
            setSelected(new Map());
          }}
          sx={{ minWidth: 220 }}
        >
          <MenuItem value="">{t("orders.allCustomers")}</MenuItem>
          {(customers.data?.items ?? []).map((customer) => (
            <MenuItem key={customer.id} value={customer.id}>
              {customer.name}
            </MenuItem>
          ))}
        </TextField>
        <Stack direction="row" spacing={1}>
          <TextField
            size="small"
            label={t("orders.searchReference")}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") applySearch();
            }}
            sx={{ minWidth: 200 }}
          />
          <Button size="small" onClick={applySearch} disabled={searchTerm === normalizeSearchTerm(searchInput)}>
            {t("actions.search")}
          </Button>
        </Stack>
        <Button
          size="small"
          onClick={resetFilters}
          disabled={!hasActiveFilters({ status, customerId: filterCustomerId, q: searchInput }) && selected.size === 0}
        >
          {t("orders.resetFilters")}
        </Button>
        <Box sx={{ flexGrow: 1 }} />
        {selected.size > 0 ? (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
            <Typography variant="body2" color="text.secondary">
              {t("orders.selectedCount", { selected: selected.size })}
            </Typography>
            <Button size="small" onClick={() => setSelected(new Map())}>
              {t("orders.clearSelection")}
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={allocateSelection.eligible.length === 0 || batch.isPending}
              onClick={() => startBatch("allocate")}
            >
              {t(BATCH_LABEL_KEYS.allocate, { eligible: allocateSelection.eligible.length })}
            </Button>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={cancelSelection.eligible.length === 0 || batch.isPending}
              onClick={() => startBatch("cancel")}
            >
              {t(BATCH_LABEL_KEYS.cancel, { eligible: cancelSelection.eligible.length })}
            </Button>
          </Stack>
        ) : null}
      </Stack>

      {orders.isError ? (
        isForbidden(orders.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ApiErrorAlert error={orders.error} />
        )
      ) : null}
      {actionError && !cancelTarget ? <ApiErrorAlert error={actionError} /> : null}
      {allocationResult ? (
        <Alert
          severity={allocationResult.skipped.length > 0 ? "warning" : "success"}
          onClose={() => setAllocationResult(null)}
          sx={{ mb: 2 }}
        >
          <AlertTitle>{t("orders.allocationResultTitle")}</AlertTitle>
          {t("orders.allocationSummary", {
            allocated: allocationResult.allocated,
            skipped: allocationResult.skipped.length,
          })}
          {allocationResult.skipped.length > 0 ? (
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              <Typography variant="subtitle2">{t("orders.allocationSkippedTitle")}</Typography>
              {allocationResult.skipped.map((skip) => (
                <Typography key={skip.id} variant="body2">
                  {t("orders.allocationSkippedLine", { reference: skip.reference, reason: skip.reason })}
                </Typography>
              ))}
            </Stack>
          ) : null}
        </Alert>
      ) : null}
      {batchResult ? (
        <Alert
          severity={batchResult.failed > 0 ? "warning" : "success"}
          onClose={() => setBatchResult(null)}
          sx={{ mb: 2 }}
        >
          <AlertTitle>{t("orders.batchResultTitle")}</AlertTitle>
          {t("orders.batchSummary", { succeeded: batchResult.succeeded, failed: batchResult.failed })}
          {batchResult.failures.length > 0 ? (
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              <Typography variant="subtitle2">{t("orders.batchFailures")}</Typography>
              {batchResult.failures.map((failure) => (
                <Typography key={failure.id} variant="body2">
                  {t("orders.batchFailureLine", {
                    reference: failure.reference,
                    label: failure.code ? t(`orders.errors.${failure.code}`, { defaultValue: failure.code }) : "",
                    code: failure.code ?? "-",
                    message: failure.message ?? "",
                  })}
                </Typography>
              ))}
            </Stack>
          ) : null}
        </Alert>
      ) : null}

      {orders.isError ? null : orders.isLoading ? (
        <LoadingBlock />
      ) : (
        <OrdersGrid
          rows={rows}
          total={total}
          loading={orders.isFetching}
          page={page}
          pageSize={pageSize}
          selection={selectionModel}
          actionPending={action.isPending || batch.isPending}
          onSelectionChange={handleSelectionChange}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          onOpen={openOrder}
          onAction={(kind, order) => {
            setActionError(null);
            if (kind === "cancel") {
              action.reset();
              setCancelTarget({ id: order.id, reference: order.reference });
              return;
            }
            action.mutate({ action: kind, id: order.id });
          }}
        />
      )}

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>{t("orders.newOrder")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label={t("orders.customer")}
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              fullWidth
            >
              {(customers.data?.items ?? []).map((customer) => (
                <MenuItem key={customer.id} value={customer.id}>
                  {customer.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("orders.warehouse")}
              value={warehouseId}
              onChange={(event) => setWarehouseId(event.target.value)}
              fullWidth
            >
              {(warehouses.data?.items ?? []).map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <Stack spacing={1}>
              {lines.map((line, index) => (
                <Stack key={index} direction="row" spacing={1} alignItems="center">
                  <TextField
                    select
                    label={t("orders.item")}
                    value={line.itemId}
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((entry, i) => (i === index ? { ...entry, itemId: event.target.value } : entry)),
                      )
                    }
                    sx={{ flexGrow: 1 }}
                  >
                    {(items.data?.items ?? []).map((item) => (
                      <MenuItem key={item.id} value={item.id}>
                        {item.sku} - {item.name}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    label={t("orders.quantity")}
                    type="number"
                    value={line.quantity}
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((entry, i) =>
                          i === index ? { ...entry, quantity: Number(event.target.value) } : entry,
                        ),
                      )
                    }
                    sx={{ width: 120 }}
                  />
                  <IconButton
                    onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                    disabled={lines.length === 1}
                  >
                    <DeleteIcon />
                  </IconButton>
                </Stack>
              ))}
              <Button startIcon={<AddIcon />} onClick={() => setLines((current) => [...current, { itemId: "", quantity: 1 }])}>
                {t("orders.addLine")}
              </Button>
            </Stack>
            {create.isError ? <ApiErrorAlert error={create.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!customerId || !warehouseId || create.isPending}
            onClick={() => create.mutate()}
          >
            {t("orders.submit")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={priorityOpen}
        onClose={() => {
          if (!allocation.isPending) setPriorityOpen(false);
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>{t("orders.allocateByPriorityTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <Typography>{t("orders.allocateByPriorityBody")}</Typography>
            {allocation.isError ? <ApiErrorAlert error={allocation.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPriorityOpen(false)} disabled={allocation.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button variant="contained" disabled={allocation.isPending} onClick={() => allocation.mutate()}>
            {t("orders.allocateByPriorityConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmAction !== null} onClose={() => setConfirmAction(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("orders.batchConfirmTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <Typography>
              {confirmAction ? t(BATCH_CONFIRM_KEYS[confirmAction], { eligible: confirmPartition.eligible.length }) : null}
            </Typography>
            {confirmPartition.skipped.length > 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("orders.batchSkippedHint", { skipped: confirmPartition.skipped.length })}
              </Typography>
            ) : null}
            {batch.isError ? <ApiErrorAlert error={batch.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmAction(null)}>{t("actions.cancel")}</Button>
          <Button variant="contained" disabled={batch.isPending} onClick={runBatch}>
            {t("orders.batchConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <CancelOrderDialog
        target={cancelTarget}
        pending={action.isPending}
        error={cancelTarget && actionError ? actionError : undefined}
        onClose={() => {
          setCancelTarget(null);
          setActionError(null);
        }}
        onConfirm={() => {
          if (cancelTarget) action.mutate({ action: "cancel", id: cancelTarget.id });
        }}
      />

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </Page>
  );
}
