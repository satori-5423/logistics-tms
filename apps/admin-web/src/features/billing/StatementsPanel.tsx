import { useState } from "react";
import AddIcon from "@mui/icons-material/Add";
import { Button, MenuItem, Stack, TextField } from "@mui/material";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Statement, StatementStatus } from "@logistics/contracts";
import { DataTable } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import CreateStatementDialog from "./CreateStatementDialog.tsx";
import { downloadCsv } from "./csv.ts";
import { statementCsvFilename } from "./filename.ts";
import { formatMoney, formatPeriod } from "./format.ts";
import StatementDetailDrawer from "./StatementDetailDrawer.tsx";
import StatementStatusChip from "./StatementStatusChip.tsx";

export default function StatementsPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const canWrite = hasPermission(principal, "billing:write");
  const [status, setStatus] = useState<StatementStatus | "">("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const statements = useQuery({
    queryKey: ["billing", "statements", status],
    queryFn: () => api.billing.listStatements({ status: status || undefined }),
  });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => api.mdm.listCustomers() });
  const customerName = (customerId: string) =>
    customers.data?.items.find((customer) => customer.id === customerId)?.name ?? customerId;

  const exportStatement = useMutation({
    mutationFn: async (statement: Statement) => ({
      statementNo: statement.statementNo,
      csv: await api.billing.exportStatementCsv(statement.id),
    }),
    onSuccess: ({ statementNo, csv }) =>
      downloadCsv(statementCsvFilename(statementNo), csv),
  });

  const columns: GridColDef<Statement>[] = [
    { field: "statementNo", headerName: t("billing.statementNo"), width: 180 },
    {
      field: "customerId",
      headerName: t("billing.customer"),
      width: 200,
      valueGetter: (_value, row) => customerName(row.customerId),
    },
    {
      field: "period",
      headerName: t("billing.period"),
      width: 210,
      sortable: false,
      valueGetter: (_value, row) => formatPeriod(row.periodStart, row.periodEnd),
    },
    {
      field: "status",
      headerName: t("billing.status"),
      width: 130,
      renderCell: (params) => <StatementStatusChip status={params.row.status} />,
    },
    {
      field: "totalAmount",
      headerName: t("billing.total"),
      width: 150,
      valueGetter: (_value, row) => formatMoney(row.totalAmount),
    },
    { field: "chargeCount", headerName: t("billing.chargeCount"), width: 110, type: "number" },
    {
      field: "actions",
      headerName: t("billing.actions"),
      width: 210,
      sortable: false,
      filterable: false,
      renderCell: (params) => (
        <>
          <Button
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              setSelectedId(params.row.id);
            }}
          >
            {t("billing.view")}
          </Button>
          <Button
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              exportStatement.mutate(params.row);
            }}
          >
            {t("billing.exportCsv")}
          </Button>
        </>
      ),
    },
  ];

  return (
    <>
      <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="center" flexWrap="wrap">
        <TextField
          select
          size="small"
          label={t("billing.filterStatus")}
          value={status}
          onChange={(event) => setStatus(event.target.value as StatementStatus | "")}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="">{t("billing.allStatuses")}</MenuItem>
          <MenuItem value="DRAFT">{t("billing.statementStatus.DRAFT")}</MenuItem>
          <MenuItem value="LOCKED">{t("billing.statementStatus.LOCKED")}</MenuItem>
        </TextField>
        {canWrite ? (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>
            {t("billing.createStatement")}
          </Button>
        ) : null}
      </Stack>

      {statements.isError ? <ErrorBlock error={statements.error} /> : null}
      {exportStatement.isError ? <ErrorBlock error={exportStatement.error} /> : null}
      {statements.isLoading ? (
        <LoadingBlock />
      ) : (
        <DataTable
          rows={statements.data?.items ?? []}
          columns={columns}
          onRowClick={(row) => setSelectedId(row.id)}
        />
      )}

      <CreateStatementDialog
        open={createOpen}
        customers={customers.data?.items ?? []}
        onClose={() => setCreateOpen(false)}
        onCreated={(statement) => {
          setCreateOpen(false);
          setSelectedId(statement.id);
        }}
      />
      <StatementDetailDrawer
        key={selectedId ?? "none"}
        statementId={selectedId}
        customers={customers.data?.items ?? []}
        onClose={() => setSelectedId(null)}
      />
    </>
  );
}
