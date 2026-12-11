import { Fragment, useState } from "react";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import {
  Box,
  Button,
  Card,
  Collapse,
  IconButton,
  LinearProgress,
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
import { keepPreviousData, useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  auditExportFilename,
  buildAuditQuery,
  emptyAuditFilters,
  formatAuditTime,
  hasNextAuditPage,
  normalizeAuditFilters,
  prettyJson,
  validateAuditFilters,
  type AuditFilterError,
  type AuditFilters,
} from "./audit.ts";
import {
  actionLabelKey,
  actorLabel,
  entityBusinessId,
  entityLabelKey,
  uniqueEntityIds,
} from "./labels.ts";
import { downloadBlob } from "./download.ts";
import {
  auditCsv,
  auditJson,
  buildAuditExportRows,
  fetchAllAuditLogs,
  fetchAllCustomers,
} from "./export.ts";

const PAGE_SIZES = [25, 50, 100];

export default function AuditLogsPanel() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const [draft, setDraft] = useState<AuditFilters>(emptyAuditFilters);
  const [filters, setFilters] = useState<AuditFilters>(emptyAuditFilters);
  const [filterError, setFilterError] = useState<AuditFilterError | null>(null);
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const logs = useQuery({
    queryKey: ["audit", "logs", filters, limit, offset],
    queryFn: () => api.platform.listAuditLogs(buildAuditQuery(filters, limit, offset)),
    placeholderData: keepPreviousData,
  });

  const items = logs.data?.items ?? [];
  const hasNext = hasNextAuditPage(items.length, limit);

  const users = useQuery({
    queryKey: ["platform", "users", "audit"],
    queryFn: () => api.platform.listUsers(),
  });
  const customers = useQuery({
    queryKey: ["customers"],
    queryFn: () => api.mdm.listCustomers(),
  });
  const statementIds = uniqueEntityIds(items, "statement");
  const invoiceIds = uniqueEntityIds(items, "invoice");
  const statementQueries = useQueries({
    queries: statementIds.map((id) => ({
      queryKey: ["billing", "statement", id],
      queryFn: () => api.billing.getStatement(id),
    })),
  });
  const invoiceQueries = useQueries({
    queries: invoiceIds.map((id) => ({
      queryKey: ["billing", "invoice", id],
      queryFn: () => api.billing.getInvoice(id),
    })),
  });

  const userNames = new Map((users.data?.items ?? []).map((user) => [user.id, user.username]));
  const customerCodes = new Map(
    (customers.data?.items ?? []).map((customer) => [customer.id, customer.code]),
  );
  const statementNos = new Map<string, string>();
  statementIds.forEach((id, index) => {
    const statement = statementQueries[index]?.data;
    if (statement) statementNos.set(id, statement.statementNo);
  });
  const invoiceNos = new Map<string, string>();
  invoiceIds.forEach((id, index) => {
    const invoice = invoiceQueries[index]?.data;
    if (invoice) invoiceNos.set(id, invoice.invoiceNo);
  });



  function apply(): void {
    const error = validateAuditFilters(draft);
    setFilterError(error);
    if (error) return;
    setFilters(normalizeAuditFilters(draft));
    setOffset(0);
    setExpanded(new Set());
  }

  function reset(): void {
    setDraft(emptyAuditFilters());
    setFilters(emptyAuditFilters());
    setFilterError(null);
    setOffset(0);
    setExpanded(new Set());
  }

  async function prepareExportRows() {
    const entries = await fetchAllAuditLogs((query) =>
      api.platform.listAuditLogs({ ...buildAuditQuery(filters, query.limit, query.offset) }),
    );
    const statementIds = uniqueEntityIds(entries, "statement");
    const invoiceIds = uniqueEntityIds(entries, "invoice");
    const [statementResults, invoiceResults, exportCustomers, exportUsers] = await Promise.all([
      Promise.allSettled(statementIds.map((id) => api.billing.getStatement(id))),
      Promise.allSettled(invoiceIds.map((id) => api.billing.getInvoice(id))),
      fetchAllCustomers((query) => api.mdm.listCustomers(query)),
      users.data ? Promise.resolve(users.data.items) : api.platform.listUsers().then((data) => data.items),
    ]);
    const exportStatementNos = new Map<string, string>();
    statementIds.forEach((id, index) => {
      const result = statementResults[index];
      if (result?.status === "fulfilled") exportStatementNos.set(id, result.value.statementNo);
    });
    const exportInvoiceNos = new Map<string, string>();
    invoiceIds.forEach((id, index) => {
      const result = invoiceResults[index];
      if (result?.status === "fulfilled") exportInvoiceNos.set(id, result.value.invoiceNo);
    });
    const exportCustomerCodes = new Map(
      exportCustomers.map((customer) => [customer.id, customer.code]),
    );
    const exportUserNames = new Map(exportUsers.map((user) => [user.id, user.username]));
    return buildAuditExportRows(entries, {
      time: (value) => formatAuditTime(value, i18n.language),
      action: (value) =>
        t(`audit.actionLabels.${actionLabelKey(value)}`, { defaultValue: value }),
      entity: (value) =>
        t(`audit.entityLabels.${entityLabelKey(value)}`, { defaultValue: value }),
      entityId: (entry) =>
        entityBusinessId(entry.entity, entry.entityId, {
          userNames: exportUserNames,
          customerCodes: exportCustomerCodes,
          statementNos: exportStatementNos,
          invoiceNos: exportInvoiceNos,
        }),
      actor: (entry) => actorLabel(entry.actorUserId, exportUserNames, t("audit.systemActor")),
    });
  }

  const exportCsv = useMutation({
    mutationFn: async () => {
      const rows = await prepareExportRows();
      return auditCsv(rows, [
        t("audit.time"),
        t("audit.action"),
        t("audit.entity"),
        t("audit.entityId"),
        t("audit.actor"),
        t("audit.data"),
      ]);
    },
    onSuccess: (csv) =>
      downloadBlob(
        auditExportFilename("csv"),
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      ),
  });

  const exportJson = useMutation({
    mutationFn: async () => auditJson(await prepareExportRows()),
    onSuccess: (json) =>
      downloadBlob(auditExportFilename("json"), new Blob([json], { type: "application/json" })),
  });

  const exporting = exportCsv.isPending || exportJson.isPending;

  function toggle(id: string): void {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
              size="small"
              label={t("audit.filterAction")}
              value={draft.action}
              onChange={(event) => setDraft((current) => ({ ...current, action: event.target.value }))}
              slotProps={{ htmlInput: { maxLength: 100 } }}
              sx={{ minWidth: 180 }}
            />
            <TextField
              size="small"
              label={t("audit.filterEntity")}
              value={draft.entity}
              onChange={(event) => setDraft((current) => ({ ...current, entity: event.target.value }))}
              slotProps={{ htmlInput: { maxLength: 100 } }}
              sx={{ minWidth: 160 }}
            />
            <TextField
              size="small"
              label={t("audit.filterEntityId")}
              value={draft.entityId}
              onChange={(event) => setDraft((current) => ({ ...current, entityId: event.target.value }))}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              sx={{ minWidth: 260 }}
            />
            <TextField
              size="small"
              label={t("audit.filterActor")}
              value={draft.actorUserId}
              onChange={(event) => {
                setDraft((current) => ({ ...current, actorUserId: event.target.value }));
                setFilterError(null);
              }}
              error={filterError === "actorInvalid"}
              helperText={
                filterError === "actorInvalid" ? t("audit.errors.actorInvalid") : undefined
              }
              sx={{ minWidth: 300 }}
            />
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button type="submit" variant="contained">
              {t("audit.apply")}
            </Button>
            <Button onClick={reset}>{t("audit.reset")}</Button>
            <Box sx={{ flexGrow: 1 }} />
            <Button
              type="button"
              variant="outlined"
              disabled={exporting}
              onClick={() => exportCsv.mutate()}
            >
              {t("audit.exportCsv")}
            </Button>
            <Button
              type="button"
              variant="outlined"
              disabled={exporting}
              onClick={() => exportJson.mutate()}
            >
              {t("audit.exportJson")}
            </Button>
          </Stack>
        </Stack>
      </Card>

      {exportCsv.isError ? <ErrorBlock error={exportCsv.error} /> : null}
      {exportJson.isError ? <ErrorBlock error={exportJson.error} /> : null}
      {logs.isError ? <ErrorBlock error={logs.error} /> : null}

      <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
        {logs.isFetching ? <LinearProgress /> : null}
        {!logs.isLoading && items.length === 0 ? (
          <EmptyState title={t("audit.empty")} description={t("audit.emptyHint")} />
        ) : (
          <TableContainer
            sx={{
              width: "100%",
              maxWidth: "100%",
              maxHeight: 620,
              overflowX: "auto",
              overflowY: "auto",
            }}
          >
            <Table stickyHeader size="small" sx={{ tableLayout: "fixed", minWidth: 1230 }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 190, whiteSpace: "nowrap" }}>{t("audit.time")}</TableCell>
                  <TableCell sx={{ width: 180, whiteSpace: "nowrap" }}>{t("audit.action")}</TableCell>
                  <TableCell sx={{ width: 140, whiteSpace: "nowrap" }}>{t("audit.entity")}</TableCell>
                  <TableCell sx={{ width: 280, whiteSpace: "nowrap" }}>{t("audit.entityId")}</TableCell>
                  <TableCell sx={{ width: 280, whiteSpace: "nowrap" }}>{t("audit.actor")}</TableCell>
                  <TableCell sx={{ width: 160, whiteSpace: "nowrap" }}>{t("audit.data")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((entry) => {
                  const isExpanded = expanded.has(entry.id);
                  return (
                    <Fragment key={entry.id}>
                      <TableRow hover onClick={() => toggle(entry.id)} sx={{ cursor: "pointer" }}>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>
                          {formatAuditTime(entry.createdAt, i18n.language)}
                        </TableCell>
                        <TableCell
                          title={entry.action}
                          sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {t(`audit.actionLabels.${actionLabelKey(entry.action)}`, {
                            defaultValue: entry.action,
                          })}
                        </TableCell>
                        <TableCell
                          title={entry.entity}
                          sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {t(`audit.entityLabels.${entityLabelKey(entry.entity)}`, {
                            defaultValue: entry.entity,
                          })}
                        </TableCell>
                        <TableCell
                          title={entry.entityId ?? ""}
                          sx={{
                            fontFamily: "monospace",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {entityBusinessId(entry.entity, entry.entityId, {
                            userNames,
                            customerCodes,
                            statementNos,
                            invoiceNos,
                          })}
                        </TableCell>
                        <TableCell
                          title={entry.actorUserId ?? ""}
                          sx={{
                            fontFamily: "monospace",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {actorLabel(entry.actorUserId, userNames, t("audit.systemActor"))}
                        </TableCell>
                        <TableCell sx={{ width: 160 }}>
                          <IconButton
                            size="small"
                            aria-label={isExpanded ? t("audit.collapse") : t("audit.expand")}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggle(entry.id);
                            }}
                          >
                            {isExpanded ? (
                              <KeyboardArrowDownIcon fontSize="small" />
                            ) : (
                              <KeyboardArrowRightIcon fontSize="small" />
                            )}
                          </IconButton>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell colSpan={6} sx={{ py: 0, borderBottom: isExpanded ? undefined : 0 }}>
                          <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                            <Box sx={{ py: 2 }}>
                              <Box
                                component="pre"
                                sx={{
                                  m: 0,
                                  p: 1.5,
                                  maxHeight: 320,
                                  overflow: "auto",
                                  bgcolor: "action.hover",
                                  borderRadius: 1,
                                  whiteSpace: "pre",
                                  fontSize: 12,
                                }}
                              >
                                {prettyJson(entry.data)}
                              </Box>
                            </Box>
                          </Collapse>
                        </TableCell>
                      </TableRow>
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Card>

      <Stack direction="row" spacing={2} justifyContent="flex-end" alignItems="center" flexWrap="wrap">
        <Typography variant="body2" color="text.secondary">
          {t("audit.page", { page: Math.floor(offset / limit) + 1 })}
        </Typography>
        <TextField
          select
          size="small"
          label={t("audit.pageSize")}
          value={limit}
          onChange={(event) => {
            setLimit(Number(event.target.value));
            setOffset(0);
            setExpanded(new Set());
          }}
          sx={{ width: 130 }}
        >
          {PAGE_SIZES.map((size) => (
            <MenuItem key={size} value={size}>
              {size}
            </MenuItem>
          ))}
        </TextField>
        <Button
          disabled={offset === 0 || logs.isFetching}
          onClick={() => {
            setOffset(Math.max(0, offset - limit));
            setExpanded(new Set());
          }}
        >
          {t("audit.previous")}
        </Button>
        <Button
          disabled={!hasNext || logs.isFetching}
          onClick={() => {
            setOffset(offset + limit);
            setExpanded(new Set());
          }}
        >
          {t("audit.next")}
        </Button>
      </Stack>
    </Stack>
  );
}
