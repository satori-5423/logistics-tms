import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CreateOrderInput, FreightQuote, Order, OrderLineInput } from "@logistics/contracts";
import type { WarehouseSourcingItem } from "@logistics/api-client";
import { useToast } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { draftSavedToast } from "./draft-notice.ts";
import FreightPreview from "./FreightPreview.tsx";
import { quotePdfFilename } from "./quote-pdf.ts";
import { downloadBlob } from "../tracking/download.ts";
import {
  EMPTY_ORDER_DRAFT,
  orderCreateInput,
  orderDraftIssues,
  orderDraftUpdateInput,
  orderDraftValid,
  orderPreviewInput,
  orderToDraft,
  type OrderDraft,
  type OrderDraftIssues,
} from "./order-form.ts";
import { createPreviewScheduler, type PreviewScheduler } from "./preview-scheduler.ts";
import SourcingSuggestions, { type SourcingStatus } from "./SourcingSuggestions.tsx";
import { sourcingRequest } from "./sourcing.ts";

export interface OrderFormDialogProps {
  /** Existing draft to edit; omit to create a new order. */
  draft?: Order;
  onClose: () => void;
  onSaved: (order: Order, kind: "created" | "draft") => void;
}

export default function OrderFormDialog({ draft, onClose, onSaved }: OrderFormDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState<OrderDraft>(() => (draft ? orderToDraft(draft) : EMPTY_ORDER_DRAFT));
  const [issues, setIssues] = useState<OrderDraftIssues | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [quote, setQuote] = useState<FreightQuote | null>(null);
  const [previewStatus, setPreviewStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [downloadingQuote, setDownloadingQuote] = useState(false);
  const [downloadQuoteError, setDownloadQuoteError] = useState(false);
  const [sourcingStatus, setSourcingStatus] = useState<SourcingStatus>("idle");
  const [sourcingItems, setSourcingItems] = useState<WarehouseSourcingItem[]>([]);

  const previewInput = useMemo(() => orderPreviewInput(form), [form.warehouseId, form.lines]);
  const previewScheduler = useRef<PreviewScheduler<Omit<CreateOrderInput, "customerId">> | null>(
    null,
  );
  if (!previewScheduler.current) {
    previewScheduler.current = createPreviewScheduler({
      delay: 500,
      run: (input) => api.customer.orders.preview(input),
      onLoading: () => setPreviewStatus("loading"),
      onResult: (result) => {
        setQuote(result);
        setPreviewStatus("ready");
      },
      onError: () => {
        setQuote(null);
        setPreviewStatus("error");
      },
    });
  }

  useEffect(() => {
    const scheduler = previewScheduler.current!;
    if (!previewInput) {
      scheduler.cancel();
      setQuote(null);
      setPreviewStatus("idle");
      return;
    }
    setDownloadQuoteError(false);
    scheduler.schedule(previewInput);
    return () => scheduler.cancel();
  }, [previewInput]);

  const sourcingInput = useMemo(() => sourcingRequest(form), [form.lines]);
  const sourcingScheduler = useRef<PreviewScheduler<{ lines: OrderLineInput[] }> | null>(null);
  if (!sourcingScheduler.current) {
    sourcingScheduler.current = createPreviewScheduler({
      delay: 500,
      run: (input) => api.customer.orders.source(input),
      onLoading: () => setSourcingStatus("loading"),
      onResult: (result) => {
        setSourcingItems(result.items);
        setSourcingStatus("ready");
      },
      onError: () => {
        setSourcingItems([]);
        setSourcingStatus("error");
      },
    });
  }

  useEffect(() => {
    const scheduler = sourcingScheduler.current!;
    if (!sourcingInput) {
      scheduler.cancel();
      setSourcingItems([]);
      setSourcingStatus("idle");
      return;
    }
    scheduler.schedule(sourcingInput);
    return () => scheduler.cancel();
  }, [sourcingInput]);

  async function downloadQuote() {
    if (!previewInput || downloadingQuote) return;
    setDownloadingQuote(true);
    setDownloadQuoteError(false);
    try {
      const blob = await api.customer.orders.quotePdf(previewInput);
      downloadBlob(quotePdfFilename(), blob);
    } catch {
      setDownloadQuoteError(true);
    } finally {
      setDownloadingQuote(false);
    }
  }

  const catalog = useQuery({
    queryKey: ["customer-catalog"],
    queryFn: () => api.customer.catalog(),
    staleTime: 5 * 60 * 1000,
  });

  function clearIssue(update: (current: OrderDraftIssues) => OrderDraftIssues) {
    setIssues((current) => (current ? update(current) : current));
  }

  function setField<Key extends "warehouseId" | "requestedDate" | "remark">(
    field: Key,
    value: OrderDraft[Key],
  ) {
    setForm((current) => ({ ...current, [field]: value }));
    if (field === "warehouseId") clearIssue((current) => ({ ...current, warehouse: false }));
    if (field === "requestedDate") clearIssue((current) => ({ ...current, date: false }));
    if (field === "remark") clearIssue((current) => ({ ...current, remark: false }));
  }

  function setLine(index: number, patch: Partial<{ itemId: string; quantity: string }>) {
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line, position) => (position === index ? { ...line, ...patch } : line)),
    }));
    clearIssue((current) => ({
      ...current,
      items: { ...current.items, [index]: false },
      quantities: { ...current.quantities, [index]: false },
    }));
  }

  function addLine() {
    setForm((current) => ({
      ...current,
      lines: [...current.lines, { itemId: "", quantity: "1" }],
    }));
  }

  function removeLine(index: number) {
    setForm((current) => ({
      ...current,
      lines: current.lines.filter((_line, position) => position !== index),
    }));
    setIssues(null);
  }

  function validate(): boolean {
    const next = orderDraftIssues(form);
    setIssues(next);
    return orderDraftValid(next);
  }

  async function saveDraft() {
    if (!validate()) return;
    setSaving(true);
    setError(null);
    try {
      const order = draft
        ? await api.customer.orders.updateDraft(draft.id, orderDraftUpdateInput(form))
        : await api.customer.orders.createDraft(orderCreateInput(form));
      showToast(draftSavedToast(t("orders.form.draftSaved")));
      onSaved(order, "draft");
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  async function create() {
    if (!validate()) return;
    setSaving(true);
    setError(null);
    try {
      const order = await api.customer.orders.create(orderCreateInput(form));
      onSaved(order, "created");
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  const warehouses = catalog.data?.warehouses ?? [];
  const items = catalog.data?.items ?? [];
  const catalogEmpty = warehouses.length === 0 || items.length === 0;

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (draft) void saveDraft();
          else void create();
        }}
        noValidate
      >
        <DialogTitle>
          {draft ? t("orders.form.editDraftTitle") : t("orders.form.title")}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {catalog.isLoading ? (
              <LoadingBlock height={140} />
            ) : catalog.isError ? (
              <ErrorBlock error={catalog.error} />
            ) : catalogEmpty ? (
              <Alert severity="warning">{t("orders.form.catalogEmpty")}</Alert>
            ) : (
              <>
                <TextField
                  select
                  label={t("orders.warehouse")}
                  value={form.warehouseId}
                  onChange={(event) => setField("warehouseId", event.target.value)}
                  error={Boolean(issues?.warehouse)}
                  helperText={issues?.warehouse ? t("orders.form.requiredWarehouse") : undefined}
                  fullWidth
                >
                  {warehouses.map((warehouse) => (
                    <MenuItem key={warehouse.id} value={warehouse.id}>
                      {warehouse.code} - {warehouse.name} ({warehouse.city})
                    </MenuItem>
                  ))}
                </TextField>

                <Stack spacing={1}>
                  <Typography variant="subtitle2">{t("orders.lines")}</Typography>
                  {form.lines.map((line, index) => (
                    <Stack key={index} direction={{ xs: "column", sm: "row" }} spacing={1}>
                      <TextField
                        select
                        label={t("orders.form.item")}
                        value={line.itemId}
                        onChange={(event) => setLine(index, { itemId: event.target.value })}
                        error={Boolean(issues?.items[index])}
                        helperText={issues?.items[index] ? t("orders.form.requiredItem") : undefined}
                        fullWidth
                      >
                        {items.map((item) => (
                          <MenuItem key={item.id} value={item.id}>
                            {item.sku} - {item.name}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField
                        label={t("orders.quantity")}
                        value={line.quantity}
                        onChange={(event) => setLine(index, { quantity: event.target.value })}
                        error={Boolean(issues?.quantities[index])}
                        helperText={
                          issues?.quantities[index] ? t("orders.form.requiredQuantity") : undefined
                        }
                        slotProps={{ htmlInput: { inputMode: "numeric" } }}
                        sx={{ width: { xs: "100%", sm: 150 } }}
                      />
                      <IconButton
                        aria-label={t("orders.form.removeLine")}
                        onClick={() => removeLine(index)}
                        disabled={form.lines.length === 1}
                      >
                        <DeleteIcon />
                      </IconButton>
                    </Stack>
                  ))}
                  <Button startIcon={<AddIcon />} onClick={addLine} sx={{ alignSelf: "flex-start" }}>
                    {t("actions.addLine")}
                  </Button>
                </Stack>

                <SourcingSuggestions
                  status={sourcingStatus}
                  items={sourcingItems}
                  selectedWarehouseId={form.warehouseId}
                  onUse={(warehouseId) => setField("warehouseId", warehouseId)}
                />

                <TextField
                  type="date"
                  label={t("orders.form.requestedDate")}
                  value={form.requestedDate}
                  onChange={(event) => setField("requestedDate", event.target.value)}
                  error={Boolean(issues?.date)}
                  helperText={issues?.date ? t("orders.form.invalidDate") : undefined}
                  slotProps={{ inputLabel: { shrink: true } }}
                  fullWidth
                />
                <TextField
                  label={t("orders.form.remark")}
                  value={form.remark}
                  onChange={(event) => setField("remark", event.target.value)}
                  error={Boolean(issues?.remark)}
                  helperText={issues?.remark ? t("orders.form.remarkTooLong") : undefined}
                  multiline
                  minRows={2}
                  fullWidth
                />

                <FreightPreview
                  status={previewStatus}
                  quote={quote}
                  canDownloadQuote={previewInput !== null}
                  downloadQuotePending={downloadingQuote}
                  downloadQuoteError={downloadQuoteError}
                  onDownloadQuote={() => void downloadQuote()}
                />
              </>
            )}
            {error ? <ErrorBlock error={error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button
            onClick={() => void saveDraft()}
            variant="outlined"
            disabled={saving || catalog.isLoading || catalog.isError || catalogEmpty}
          >
            {t("orders.form.saveDraft")}
          </Button>
          {draft ? null : (
            <Button
              type="submit"
              variant="contained"
              disabled={saving || catalog.isLoading || catalog.isError || catalogEmpty}
            >
              {t("actions.create")}
            </Button>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}
