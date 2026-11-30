import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { CreateAsnInput } from "@logistics/api-client";
import type { Item, Warehouse } from "@logistics/contracts";
import { ErrorBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import {
  defaultAsnNo,
  validateAsnDraft,
  type AsnDraft,
  type AsnDraftLine,
} from "./asns.ts";

function emptyLine(): AsnDraftLine {
  return { itemId: "", quantity: "1", batch: "", expiryDate: "" };
}

function emptyDraft(): AsnDraft {
  return {
    asnNo: defaultAsnNo(),
    warehouseId: "",
    supplierName: "",
    expectedAt: "",
    lines: [emptyLine()],
  };
}

export interface CreateAsnDialogProps {
  open: boolean;
  warehouses: Warehouse[];
  items: Item[];
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSubmit: (input: CreateAsnInput) => void;
}

/** Registers an expected inbound shipment with at least one item line. */
export default function CreateAsnDialog({
  open,
  warehouses,
  items,
  pending,
  error,
  onClose,
  onSubmit,
}: CreateAsnDialogProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<AsnDraft>(emptyDraft);
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(emptyDraft());
    setAttempted(false);
  }, [open]);

  const validation = validateAsnDraft(draft);
  const errors = validation.errors;

  function updateLine(index: number, patch: Partial<AsnDraftLine>) {
    setDraft((current) => ({
      ...current,
      lines: current.lines.map((line, lineIndex) =>
        lineIndex === index ? { ...line, ...patch } : line,
      ),
    }));
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{t("warehouse.asns.createTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t("warehouse.asns.createHint")}
          </Typography>

          {error ? (
            isForbidden(error) ? (
              <Alert severity="warning">{t("common.noPermission")}</Alert>
            ) : (
              <ErrorBlock error={error} />
            )
          ) : null}

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              select
              label={t("warehouse.warehouse")}
              value={draft.warehouseId}
              onChange={(event) =>
                setDraft((current) => ({ ...current, warehouseId: event.target.value }))
              }
              error={attempted && errors.warehouseId}
              helperText={
                attempted && errors.warehouseId ? t("warehouse.asns.warehouseRequired") : undefined
              }
              required
              sx={{ flexGrow: 1 }}
            >
              {warehouses.map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("warehouse.asns.asnNo")}
              value={draft.asnNo}
              onChange={(event) =>
                setDraft((current) => ({ ...current, asnNo: event.target.value }))
              }
              error={attempted && errors.asnNo}
              helperText={attempted && errors.asnNo ? t("warehouse.asns.asnNoRequired") : undefined}
              required
              sx={{ flexGrow: 1 }}
            />
          </Stack>

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              label={t("warehouse.asns.supplier")}
              value={draft.supplierName}
              onChange={(event) =>
                setDraft((current) => ({ ...current, supplierName: event.target.value }))
              }
              error={attempted && errors.supplierName}
              helperText={
                attempted && errors.supplierName ? t("warehouse.asns.supplierRequired") : undefined
              }
              required
              sx={{ flexGrow: 1 }}
            />
            <TextField
              label={t("warehouse.asns.expectedAt")}
              type="datetime-local"
              value={draft.expectedAt}
              onChange={(event) =>
                setDraft((current) => ({ ...current, expectedAt: event.target.value }))
              }
              error={attempted && errors.expectedAt}
              helperText={
                attempted && errors.expectedAt ? t("warehouse.asns.expectedAtInvalid") : undefined
              }
              slotProps={{ inputLabel: { shrink: true } }}
              required
              sx={{ flexGrow: 1 }}
            />
          </Stack>

          <Divider />

          {draft.lines.map((line, index) => (
            <Stack key={index} spacing={1}>
              <Typography variant="caption" color="text.secondary">
                {t("warehouse.asns.lineLabel", { line: index + 1 })}
              </Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems={{ sm: "flex-start" }}>
                <TextField
                  select
                  label={t("warehouse.item")}
                  value={line.itemId}
                  onChange={(event) => updateLine(index, { itemId: event.target.value })}
                  error={attempted && errors.lineItem[index]}
                  helperText={
                    attempted && errors.lineItem[index] ? t("warehouse.asns.itemRequired") : undefined
                  }
                  required
                  sx={{ flexGrow: 1, minWidth: { sm: 200 } }}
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
                  value={line.quantity}
                  onChange={(event) => updateLine(index, { quantity: event.target.value })}
                  error={attempted && errors.lineQuantity[index]}
                  helperText={
                    attempted && errors.lineQuantity[index] ? t("warehouse.asns.quantityInvalid") : undefined
                  }
                  slotProps={{ htmlInput: { min: 1, step: 1 } }}
                  sx={{ width: { xs: "100%", sm: 120 } }}
                />
                <TextField
                  label={t("warehouse.batch")}
                  value={line.batch}
                  onChange={(event) => updateLine(index, { batch: event.target.value })}
                  slotProps={{ htmlInput: { maxLength: 64 } }}
                  sx={{ width: { xs: "100%", sm: 140 } }}
                />
                <TextField
                  label={t("warehouse.expiry")}
                  type="date"
                  value={line.expiryDate}
                  onChange={(event) => updateLine(index, { expiryDate: event.target.value })}
                  error={attempted && errors.lineExpiry[index]}
                  helperText={
                    attempted && errors.lineExpiry[index] ? t("warehouse.asns.expiryInvalid") : undefined
                  }
                  slotProps={{ inputLabel: { shrink: true } }}
                  sx={{ width: { xs: "100%", sm: 160 } }}
                />
                <Button
                  color="inherit"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      lines: current.lines.filter((_line, lineIndex) => lineIndex !== index),
                    }))
                  }
                  sx={{ alignSelf: { xs: "stretch", sm: "center" } }}
                >
                  {t("warehouse.asns.removeLine")}
                </Button>
              </Stack>
            </Stack>
          ))}

          <Button
            onClick={() =>
              setDraft((current) => ({ ...current, lines: [...current.lines, emptyLine()] }))
            }
            sx={{ alignSelf: "flex-start" }}
          >
            {t("warehouse.asns.addLine")}
          </Button>
          {attempted && errors.noLines ? (
            <Typography variant="body2" color="error">
              {t("warehouse.asns.noLines")}
            </Typography>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pending}>
          {t("actions.cancel")}
        </Button>
        <Button
          variant="contained"
          disabled={pending}
          onClick={() => {
            setAttempted(true);
            if (validation.input) onSubmit(validation.input);
          }}
        >
          {t("warehouse.asns.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
