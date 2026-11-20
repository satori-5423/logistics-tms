import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Carrier } from "@logistics/contracts";
import type {
  CarrierCostSettlement,
  CarrierSettlementStatus,
  UpdateCarrierSettlementInput,
} from "@logistics/api-client";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { fetchAllCustomers } from "./aging.ts";
import CarrierSettlementStatusChip from "./CarrierSettlementStatusChip.tsx";
import {
  isValidSettlementRange,
  normalizePaymentReference,
  settlementActions,
  type SettlementAction,
} from "./carrier-settlements.ts";
import { formatMoney } from "./format.ts";
import { customerLabel } from "./lookup.ts";

interface SettlementFilters {
  status: CarrierSettlementStatus | "";
  carrierId: string;
  from: string;
  to: string;
}

const STATUSES: CarrierSettlementStatus[] = ["PENDING", "APPROVED", "PAID", "DISPUTED"];

export default function CarrierSettlementsPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "billing:write");
  const [draft, setDraft] = useState<SettlementFilters>({
    status: "",
    carrierId: "",
    from: "",
    to: "",
  });
  const [filters, setFilters] = useState<SettlementFilters>(draft);
  const [rangeError, setRangeError] = useState(false);
  const [pending, setPending] = useState<{
    settlement: CarrierCostSettlement;
    action: SettlementAction;
  } | null>(null);
  const [reference, setReference] = useState("");
  const [notice, setNotice] = useState(false);

  const settlements = useQuery({
    queryKey: ["carrierSettlements", filters],
    queryFn: () =>
      api.billing.carrierSettlements.list({
        status: filters.status || undefined,
        carrierId: filters.carrierId || undefined,
        from: filters.from || undefined,
        to: filters.to || undefined,
      }),
  });
  const carriers = useQuery({ queryKey: ["carriers"], queryFn: () => api.mdm.listCarriers() });
  const customers = useQuery({
    queryKey: ["customers", "all"],
    queryFn: () => fetchAllCustomers((query) => api.mdm.listCustomers(query)),
  });

  const update = useMutation({
    mutationFn: async () => {
      if (!pending) throw new Error("no settlement action");
      const status: CarrierSettlementStatus =
        pending.action === "pay"
          ? "PAID"
          : pending.action === "approve"
            ? "APPROVED"
            : "DISPUTED";
      const input: UpdateCarrierSettlementInput = {
        status,
        ...(pending.action === "pay"
          ? { paymentReference: normalizePaymentReference(reference) }
          : {}),
      };
      return api.billing.carrierSettlements.update(pending.settlement.costId, input);
    },
    onSuccess: async () => {
      setPending(null);
      setReference("");
      setNotice(true);
      await queryClient.invalidateQueries({ queryKey: ["carrierSettlements"] });
    },
  });

  function apply(): void {
    if (!isValidSettlementRange(draft.from, draft.to)) {
      setRangeError(true);
      return;
    }
    setRangeError(false);
    setFilters({ ...draft });
    setNotice(false);
  }

  function reset(): void {
    const empty: SettlementFilters = { status: "", carrierId: "", from: "", to: "" };
    setDraft(empty);
    setFilters(empty);
    setRangeError(false);
    setNotice(false);
  }

  function startAction(settlement: CarrierCostSettlement, action: SettlementAction): void {
    setNotice(false);
    setReference(settlement.paymentReference ?? "");
    setPending({ settlement, action });
  }

  const rows = settlements.data?.items ?? [];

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
              select
              size="small"
              label={t("billing.filterStatus")}
              value={draft.status}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  status: event.target.value as CarrierSettlementStatus | "",
                }))
              }
              sx={{ minWidth: 180 }}
            >
              <MenuItem value="">{t("billing.allStatuses")}</MenuItem>
              {STATUSES.map((status) => (
                <MenuItem key={status} value={status}>
                  {t(`billing.settlementStatus.${status}`)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label={t("billing.carrier")}
              value={draft.carrierId}
              onChange={(event) =>
                setDraft((current) => ({ ...current, carrierId: event.target.value }))
              }
              sx={{ minWidth: 200 }}
            >
              <MenuItem value="">{t("billing.allCarriers")}</MenuItem>
              {(carriers.data?.items ?? []).map((carrier: Carrier) => (
                <MenuItem key={carrier.id} value={carrier.id}>
                  {carrier.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              type="date"
              size="small"
              label={t("billing.incurredFrom")}
              value={draft.from}
              onChange={(event) =>
                setDraft((current) => ({ ...current, from: event.target.value }))
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              type="date"
              size="small"
              label={t("billing.incurredTo")}
              value={draft.to}
              onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))}
              error={rangeError}
              helperText={rangeError ? t("billing.errors.settlementRange") : undefined}
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            />
            <Button type="submit" variant="contained">
              {t("actions.search")}
            </Button>
            <Button onClick={reset}>{t("billing.resetFilters")}</Button>
          </Stack>
        </Stack>
      </Card>

      {notice ? <Alert severity="success">{t("billing.settlementSaved")}</Alert> : null}
      {settlements.isError ? (
        <ErrorBlock error={settlements.error} />
      ) : settlements.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState title={t("billing.settlementsEmpty")} minHeight={120} />
      ) : (
        <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
          <TableContainer
            sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}
          >
            <Table size="small" sx={{ minWidth: 1100 }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("billing.costId")}</TableCell>
                  <TableCell>{t("billing.waybill")}</TableCell>
                  <TableCell>{t("billing.carrier")}</TableCell>
                  <TableCell>{t("billing.customer")}</TableCell>
                  <TableCell align="right">{t("billing.amount")}</TableCell>
                  <TableCell>{t("billing.incurredOn")}</TableCell>
                  <TableCell>{t("billing.status")}</TableCell>
                  {canWrite ? <TableCell align="right">{t("billing.actions")}</TableCell> : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((settlement) => (
                  <TableRow key={settlement.costId}>
                    <TableCell title={settlement.costId}>{settlement.costId.slice(0, 8)}</TableCell>
                    <TableCell>{settlement.waybillNo ?? "-"}</TableCell>
                    <TableCell>{settlement.carrierName ?? "-"}</TableCell>
                    <TableCell>{customerLabel(customers.data ?? [], settlement.customerId)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatMoney(settlement.amount)}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{settlement.incurredOn}</TableCell>
                    <TableCell>
                      <CarrierSettlementStatusChip status={settlement.status} />
                    </TableCell>
                    {canWrite ? (
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                          {settlementActions(settlement.status).map((action) => (
                            <Button
                              key={action}
                              size="small"
                              onClick={() => startAction(settlement, action)}
                            >
                              {t(`billing.settlementAction.${action}`)}
                            </Button>
                          ))}
                        </Stack>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}

      {update.isError ? <ErrorBlock error={update.error} /> : null}

      <Dialog open={pending !== null} onClose={() => setPending(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {pending ? t(`billing.settlementAction.${pending.action}`) : ""}
        </DialogTitle>
        <DialogContent>
          {pending ? (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2">
                {t("billing.settlementConfirm", {
                  waybill: pending.settlement.waybillNo ?? pending.settlement.costId.slice(0, 8),
                })}
              </Typography>
              {pending.action === "pay" ? (
                <TextField
                  label={t("billing.paymentReference")}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  slotProps={{ htmlInput: { maxLength: 200 } }}
                />
              ) : null}
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)} disabled={update.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button variant="contained" onClick={() => update.mutate()} disabled={update.isPending}>
            {pending ? t(`billing.settlementAction.${pending.action}`) : ""}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
