import { useMemo, useState } from "react";
import {
  Alert,
  AlertTitle,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { CarrierRate, CarrierRateInput } from "@logistics/api-client";
import { formatMoney } from "@logistics/i18n";
import { DataTable } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import {
  currencyFractionDigits,
  EMPTY_CARRIER_RATE_FILTERS,
  formatAmountInput,
  hasActiveRateFilters,
  isValidTransitDays,
  isValidValidityWindow,
  parseAmountToMinor,
  RATE_CURRENCIES,
  rateErrorCode,
  rateErrorMessage,
  toCarrierRateQuery,
  type CarrierRateActiveFilter,
  type CarrierRateFilterState,
} from "./rates.ts";

const PAGE_SIZE = 100;

type SavePayload =
  | { mode: "update"; id: string; input: Partial<CarrierRateInput> }
  | { mode: "create"; input: CarrierRateInput };

interface RateFormState {
  carrierId: string;
  originCity: string;
  destinationCity: string;
  serviceLevel: string;
  transitDays: string;
  amount: string;
  currency: string;
  validFrom: string;
  validTo: string;
}

const EMPTY_RATE_FORM: RateFormState = {
  carrierId: "",
  originCity: "",
  destinationCity: "",
  serviceLevel: "STANDARD",
  transitDays: "3",
  amount: "",
  currency: "CNY",
  validFrom: "",
  validTo: "",
};

function RateErrorAlert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const code = rateErrorCode(error);
  return (
    <Alert severity="error">
      {code ? (
        <AlertTitle>
          {t(`mdm.rates.errors.${code}`, { defaultValue: code })} ({code})
        </AlertTitle>
      ) : null}
      <Typography variant="body2">{rateErrorMessage(error)}</Typography>
    </Alert>
  );
}

export default function CarrierRatesPanel() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "mdm:write");

  const [draft, setDraft] = useState<CarrierRateFilterState>(EMPTY_CARRIER_RATE_FILTERS);
  const [applied, setApplied] = useState<CarrierRateFilterState>(EMPTY_CARRIER_RATE_FILTERS);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CarrierRate | null>(null);
  const [form, setForm] = useState<RateFormState>(EMPTY_RATE_FORM);
  const [archiveTarget, setArchiveTarget] = useState<CarrierRate | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rates = useQuery({
    queryKey: ["carrier-rates", "list", applied],
    queryFn: () => api.mdm.listCarrierRates(toCarrierRateQuery(applied, 1, PAGE_SIZE)),
    placeholderData: keepPreviousData,
  });

  const carrierSource = useQuery({ queryKey: ["carriers"], queryFn: () => api.mdm.listCarriers() });
  const carriers = useMemo(
    () => [...(carrierSource.data?.items ?? [])].sort((left, right) => left.name.localeCompare(right.name)),
    [carrierSource.data],
  );
  const activeCarriers = useMemo(() => carriers.filter((carrier) => carrier.active), [carriers]);
  // A rate may keep pointing at a carrier that was archived after the fact.
  const formCarriers = useMemo(
    () => carriers.filter((carrier) => carrier.active || carrier.id === editing?.carrierId),
    [carriers, editing],
  );

  const amountMinor = parseAmountToMinor(form.amount, form.currency);
  const amountInvalid = form.amount.trim() !== "" && amountMinor === null;
  const windowInvalid = !isValidValidityWindow(form.validFrom, form.validTo);
  const transitInvalid = !isValidTransitDays(form.transitDays);
  const canSubmit =
    Boolean(form.carrierId && form.originCity.trim() && form.destinationCity.trim()) &&
    amountMinor !== null &&
    !windowInvalid &&
    !transitInvalid;

  const save = useMutation({
    mutationFn: async (payload: SavePayload) =>
      payload.mode === "update"
        ? api.mdm.updateCarrierRate(payload.id, payload.input)
        : api.mdm.createCarrierRate(payload.input),
    onSuccess: async (_data, variables) => {
      setFormOpen(false);
      setEditing(null);
      setNotice(variables.mode === "update" ? "mdm.rates.updated" : "mdm.rates.created");
      await queryClient.invalidateQueries({ queryKey: ["carrier-rates"] });
    },
  });

  const archive = useMutation({
    mutationFn: (id: string) => api.mdm.archiveCarrierRate(id),
    onSuccess: async () => {
      setArchiveTarget(null);
      setNotice("mdm.rates.archivedNotice");
      await queryClient.invalidateQueries({ queryKey: ["carrier-rates"] });
    },
  });

  function applyFilters() {
    setApplied(draft);
  }

  function resetFilters() {
    setDraft(EMPTY_CARRIER_RATE_FILTERS);
    setApplied(EMPTY_CARRIER_RATE_FILTERS);
  }

  function openCreate() {
    save.reset();
    setEditing(null);
    setForm(EMPTY_RATE_FORM);
    setFormOpen(true);
  }

  function openEdit(rate: CarrierRate) {
    save.reset();
    setEditing(rate);
    setForm({
      carrierId: rate.carrierId,
      originCity: rate.originCity,
      destinationCity: rate.destinationCity,
      serviceLevel: rate.serviceLevel,
      transitDays: String(rate.transitDays),
      amount: formatAmountInput(rate.amount.amount, rate.amount.currency),
      currency: rate.amount.currency,
      validFrom: rate.validFrom ?? "",
      validTo: rate.validTo ?? "",
    });
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    save.reset();
  }

  function openArchive(rate: CarrierRate) {
    archive.reset();
    setArchiveTarget(rate);
  }

  function closeArchive() {
    setArchiveTarget(null);
    archive.reset();
  }

  function submitForm() {
    if (amountMinor === null || !canSubmit) return;
    const editable: Omit<CarrierRateInput, "carrierId"> = {
      originCity: form.originCity.trim(),
      destinationCity: form.destinationCity.trim(),
      amount: { amount: amountMinor, currency: form.currency },
      ...(form.serviceLevel.trim() ? { serviceLevel: form.serviceLevel.trim() } : {}),
      ...(form.transitDays.trim() ? { transitDays: Number(form.transitDays) } : {}),
      validFrom: editing ? form.validFrom || null : form.validFrom || undefined,
      validTo: editing ? form.validTo || null : form.validTo || undefined,
    };
    if (editing) {
      // The API rejects an archived carrier, so only send the id when it changed.
      const carrierChanged = editing.carrierId !== form.carrierId;
      save.mutate({
        mode: "update",
        id: editing.id,
        input: { ...editable, ...(carrierChanged ? { carrierId: form.carrierId } : {}) },
      });
      return;
    }
    save.mutate({ mode: "create", input: { ...editable, carrierId: form.carrierId } });
  }

  const columns: GridColDef<CarrierRate>[] = [
    { field: "carrierName", headerName: t("mdm.rates.carrier"), width: 150 },
    {
      field: "originCity",
      headerName: t("mdm.rates.lane"),
      flex: 1,
      minWidth: 220,
      valueGetter: (_value, row) =>
        t("mdm.rates.lane", { origin: row.originCity, destination: row.destinationCity }),
    },
    { field: "serviceLevel", headerName: t("mdm.rates.serviceLevel"), width: 130 },
    { field: "transitDays", headerName: t("mdm.rates.transitDays"), width: 120 },
    {
      field: "amount",
      headerName: t("mdm.rates.amount"),
      width: 150,
      valueGetter: (_value, row) =>
        formatMoney(row.amount.amount, { currency: row.amount.currency, locale: i18n.language }),
    },
    {
      field: "validFrom",
      headerName: t("mdm.rates.validFrom"),
      width: 130,
      valueGetter: (_value, row) => row.validFrom ?? t("mdm.rates.openEnded"),
    },
    {
      field: "validTo",
      headerName: t("mdm.rates.validTo"),
      width: 130,
      valueGetter: (_value, row) => row.validTo ?? t("mdm.rates.openEnded"),
    },
    {
      field: "active",
      headerName: t("mdm.rates.status"),
      width: 110,
      renderCell: (params) => (
        <Chip
          size="small"
          color={params.row.active ? "success" : "default"}
          label={t(params.row.active ? "mdm.rates.active" : "mdm.rates.archived")}
        />
      ),
    },
    ...(canWrite
      ? [
          {
            field: "actions",
            headerName: t("mdm.rates.actions"),
            width: 180,
            sortable: false,
            renderCell: (params: { row: CarrierRate }) => (
              <Stack direction="row" spacing={0.5}>
                <Button size="small" onClick={() => openEdit(params.row)}>
                  {t("mdm.rates.edit")}
                </Button>
                <Button
                  size="small"
                  color="inherit"
                  disabled={!params.row.active}
                  onClick={() => openArchive(params.row)}
                >
                  {t("mdm.rates.archive")}
                </Button>
              </Stack>
            ),
          } satisfies GridColDef<CarrierRate>,
        ]
      : []),
  ];

  return (
    <Stack spacing={2}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.5}
        alignItems={{ xs: "stretch", md: "center" }}
        flexWrap="wrap"
        useFlexGap
      >
        <TextField
          select
          size="small"
          label={t("mdm.rates.carrier")}
          value={draft.carrierId}
          onChange={(event) => setDraft({ ...draft, carrierId: event.target.value })}
          sx={{ minWidth: 180 }}
        >
          <MenuItem value="">{t("mdm.rates.allCarriers")}</MenuItem>
          {carriers.map((carrier) => (
            <MenuItem key={carrier.id} value={carrier.id}>
              {carrier.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          label={t("mdm.rates.origin")}
          value={draft.originCity}
          onChange={(event) => setDraft({ ...draft, originCity: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") applyFilters();
          }}
          sx={{ width: 150 }}
        />
        <TextField
          size="small"
          label={t("mdm.rates.destination")}
          value={draft.destinationCity}
          onChange={(event) => setDraft({ ...draft, destinationCity: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") applyFilters();
          }}
          sx={{ width: 150 }}
        />
        <TextField
          size="small"
          label={t("mdm.rates.serviceLevel")}
          value={draft.serviceLevel}
          onChange={(event) => setDraft({ ...draft, serviceLevel: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") applyFilters();
          }}
          sx={{ width: 140 }}
        />
        <TextField
          select
          size="small"
          label={t("mdm.rates.status")}
          value={draft.active}
          onChange={(event) => setDraft({ ...draft, active: event.target.value as CarrierRateActiveFilter })}
          sx={{ width: 150 }}
        >
          <MenuItem value="all">{t("mdm.rates.allStatuses")}</MenuItem>
          <MenuItem value="active">{t("mdm.rates.activeOnly")}</MenuItem>
          <MenuItem value="archived">{t("mdm.rates.archivedOnly")}</MenuItem>
        </TextField>
        <Button size="small" variant="contained" onClick={applyFilters}>
          {t("actions.search")}
        </Button>
        <Button size="small" onClick={resetFilters} disabled={!hasActiveRateFilters(draft)}>
          {t("mdm.rates.resetFilters")}
        </Button>
        <Stack direction="row" spacing={1} sx={{ flexGrow: 1 }} justifyContent="flex-end">
          {canWrite ? (
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              disabled={activeCarriers.length === 0}
              onClick={openCreate}
            >
              {t("mdm.rates.newRate")}
            </Button>
          ) : null}
        </Stack>
      </Stack>

      {rates.isError ? <RateErrorAlert error={rates.error} /> : null}
      {canWrite && activeCarriers.length === 0 && !carrierSource.isLoading ? (
        <Alert severity="info">{t("mdm.rates.noCarriers")}</Alert>
      ) : null}
      {rates.data && rates.data.total > rates.data.items.length ? (
        <Typography variant="caption" color="text.secondary">
          {t("mdm.rates.truncated", { shown: rates.data.items.length, total: rates.data.total })}
        </Typography>
      ) : null}

      <DataTable
        rows={rates.data?.items ?? []}
        columns={columns}
        loading={rates.isLoading || rates.isFetching}
        height={520}
      />

      <Dialog open={formOpen} onClose={closeForm} fullWidth maxWidth="sm">
        <DialogTitle>{editing ? t("mdm.rates.editTitle") : t("mdm.rates.createTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label={t("mdm.rates.carrier")}
              value={form.carrierId}
              onChange={(event) => setForm({ ...form, carrierId: event.target.value })}
              required
              fullWidth
            >
              {formCarriers.map((carrier) => (
                <MenuItem key={carrier.id} value={carrier.id}>
                  {carrier.name}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={1.5}>
              <TextField
                label={t("mdm.rates.origin")}
                value={form.originCity}
                onChange={(event) => setForm({ ...form, originCity: event.target.value })}
                required
                fullWidth
              />
              <TextField
                label={t("mdm.rates.destination")}
                value={form.destinationCity}
                onChange={(event) => setForm({ ...form, destinationCity: event.target.value })}
                required
                fullWidth
              />
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <TextField
                label={t("mdm.rates.serviceLevel")}
                value={form.serviceLevel}
                onChange={(event) => setForm({ ...form, serviceLevel: event.target.value })}
                fullWidth
              />
              <TextField
                label={t("mdm.rates.transitDays")}
                type="number"
                value={form.transitDays}
                onChange={(event) => setForm({ ...form, transitDays: event.target.value })}
                error={transitInvalid}
                fullWidth
              />
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <TextField
                label={t("mdm.rates.amount")}
                value={form.amount}
                onChange={(event) => setForm({ ...form, amount: event.target.value })}
                error={amountInvalid}
                helperText={
                  amountInvalid
                    ? t("mdm.rates.invalidAmount")
                    : t("mdm.rates.amountHint", { digits: currencyFractionDigits(form.currency) })
                }
                required
                fullWidth
              />
              <TextField
                select
                label={t("mdm.rates.currency")}
                value={form.currency}
                onChange={(event) => setForm({ ...form, currency: event.target.value })}
                sx={{ width: 140 }}
              >
                {RATE_CURRENCIES.map((currency) => (
                  <MenuItem key={currency} value={currency}>
                    {currency}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <TextField
                label={t("mdm.rates.validFrom")}
                type="date"
                value={form.validFrom}
                onChange={(event) => setForm({ ...form, validFrom: event.target.value })}
                slotProps={{ inputLabel: { shrink: true } }}
                fullWidth
              />
              <TextField
                label={t("mdm.rates.validTo")}
                type="date"
                value={form.validTo}
                onChange={(event) => setForm({ ...form, validTo: event.target.value })}
                error={windowInvalid}
                helperText={windowInvalid ? t("mdm.rates.invalidWindow") : undefined}
                slotProps={{ inputLabel: { shrink: true } }}
                fullWidth
              />
            </Stack>
            {save.isError ? <RateErrorAlert error={save.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeForm}>{t("actions.cancel")}</Button>
          <Button variant="contained" disabled={!canSubmit || save.isPending} onClick={submitForm}>
            {t("mdm.rates.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={archiveTarget !== null} onClose={closeArchive} fullWidth maxWidth="xs">
        <DialogTitle>{t("mdm.rates.archiveTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <Typography>
              {archiveTarget
                ? t("mdm.rates.archiveBody", {
                    carrier: archiveTarget.carrierName,
                    origin: archiveTarget.originCity,
                    destination: archiveTarget.destinationCity,
                  })
                : null}
            </Typography>
            {archive.isError ? <RateErrorAlert error={archive.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeArchive}>{t("actions.cancel")}</Button>
          <Button
            variant="contained"
            disabled={archive.isPending}
            onClick={() => {
              if (archiveTarget) archive.mutate(archiveTarget.id);
            }}
          >
            {t("mdm.rates.archiveConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </Stack>
  );
}
