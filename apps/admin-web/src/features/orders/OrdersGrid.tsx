import type { MouseEvent } from "react";
import { Button, Card, Stack } from "@mui/material";
import { DataGrid, type GridColDef, type GridRowSelectionModel } from "@mui/x-data-grid";
import { useTranslation } from "react-i18next";
import type { Order } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { StatusChip } from "@logistics/ui-kit";
import { type OrderAction } from "./lib.ts";

export interface OrdersGridProps {
  rows: Order[];
  /** Total rows on the server, used by server-side pagination. */
  total: number;
  loading: boolean;
  /** One-based page, as returned by the orders API. */
  page: number;
  pageSize: number;
  selection: GridRowSelectionModel;
  actionPending: boolean;
  onSelectionChange: (selection: GridRowSelectionModel) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onOpen: (order: Order) => void;
  onAction: (action: OrderAction, order: Order) => void;
}

/**
 * The ui-kit DataTable only offers client-side pagination and no row selection,
 * so the orders console renders the MUI grid directly while keeping the ui-kit
 * theme, Page and StatusChip around it.
 */
export default function OrdersGrid({
  rows,
  total,
  loading,
  page,
  pageSize,
  selection,
  actionPending,
  onSelectionChange,
  onPageChange,
  onPageSizeChange,
  onOpen,
  onAction,
}: OrdersGridProps) {
  const { t, i18n } = useTranslation();

  const columns: GridColDef<Order>[] = [
    {
      field: "reference",
      headerName: t("orders.reference"),
      width: 170,
      sortable: false,
      renderCell: (params) => (
        <Button
          size="small"
          onClick={(event) => {
            event.stopPropagation();
            onOpen(params.row);
          }}
        >
          {params.row.reference}
        </Button>
      ),
    },
    { field: "customerName", headerName: t("orders.customer"), flex: 1, minWidth: 160, sortable: false },
    { field: "warehouseName", headerName: t("orders.warehouse"), flex: 1, minWidth: 160, sortable: false },
    {
      field: "status",
      headerName: t("orders.status"),
      width: 130,
      sortable: false,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    {
      field: "priority",
      headerName: t("orders.priority"),
      width: 110,
      type: "number",
      valueGetter: (_value, row) => row.priority ?? 0,
    },
    { field: "lineCount", headerName: t("orders.lines"), width: 90, sortable: false },
    { field: "waybillNo", headerName: t("orders.waybill"), width: 160, sortable: false },
    {
      field: "createdAt",
      headerName: t("orders.createdAt"),
      width: 190,
      sortable: false,
      valueGetter: (_value, row) => formatDateTime(row.createdAt, { locale: i18n.language }),
    },
    {
      field: "actions",
      headerName: t("orders.actions"),
      width: 250,
      sortable: false,
      renderCell: (params) => {
        const run = (event: MouseEvent, action: OrderAction) => {
          event.stopPropagation();
          onAction(action, params.row);
        };
        return (
          <Stack direction="row" spacing={0.5}>
            {params.row.status === "CREATED" ? (
              <Button size="small" disabled={actionPending} onClick={(event) => run(event, "allocate")}>
                {t("orders.allocate")}
              </Button>
            ) : null}
            {params.row.status === "ALLOCATED" ? (
              <Button size="small" disabled={actionPending} onClick={(event) => run(event, "ship")}>
                {t("orders.ship")}
              </Button>
            ) : null}
            {params.row.status === "CREATED" || params.row.status === "ALLOCATED" ? (
              <Button
                size="small"
                color="error"
                disabled={actionPending}
                onClick={(event) => run(event, "cancel")}
              >
                {t("orders.cancelOrder")}
              </Button>
            ) : null}
          </Stack>
        );
      },
    },
  ];

  return (
    <Card sx={{ height: 600 }}>
      <DataGrid<Order>
        rows={rows}
        columns={columns}
        loading={loading}
        checkboxSelection
        disableRowSelectionOnClick
        rowSelectionModel={selection}
        onRowSelectionModelChange={onSelectionChange}
        paginationMode="server"
        rowCount={total}
        paginationModel={{ page: page - 1, pageSize }}
        onPaginationModelChange={(model) => {
          if (model.pageSize !== pageSize) {
            onPageSizeChange(model.pageSize);
            onPageChange(1);
            return;
          }
          if (model.page + 1 !== page) onPageChange(model.page + 1);
        }}
        pageSizeOptions={[10, 20, 50]}
        onRowClick={(params) => onOpen(params.row)}
        localeText={{
          noRowsLabel: t("common.empty"),
          footerTotalRows: t("common.total"),
          paginationRowsPerPage: t("orders.rowsPerPage"),
          paginationDisplayedRows: ({ from, to, count }) =>
            t("orders.paginationRange", { from, to, total: count }),
        }}
        sx={{ border: 0 }}
      />
    </Card>
  );
}
