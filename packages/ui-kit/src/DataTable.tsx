import { DataGrid, type GridColDef, type GridLocaleText, type GridValidRowModel } from "@mui/x-data-grid";
import { Box, Card, Skeleton, Stack } from "@mui/material";
import { useTranslation } from "react-i18next";
import { isInteractiveKeyboardTarget, isRowActivationKey } from "./keyboard.ts";
import { uiKitText } from "./resources.ts";

export interface DataTableProps<R extends GridValidRowModel> {
  rows: R[];
  columns: GridColDef<R>[];
  loading?: boolean;
  onRowClick?: (row: R) => void;
  height?: number;
  /** Accessible name for the grid; pass the visible table heading when available. */
  ariaLabel?: string;
  /** Number of skeleton rows shown on the first load when `rows` is empty. */
  loadingRows?: number;
}

function TableSkeleton({ columns, rows, height }: { columns: number; rows: number; height: number }) {
  const columnCount = Math.max(1, Math.min(columns, 6));
  const rowCount = Math.max(1, rows);
  return (
    <Box sx={{ height, p: 2, overflow: "hidden" }} aria-hidden="true">
      <Stack direction="row" spacing={2} sx={{ pb: 2 }}>
        {Array.from({ length: columnCount }, (_, index) => (
          <Skeleton key={`header-${index}`} variant="text" height={28} sx={{ flex: 1 }} />
        ))}
      </Stack>
      <Stack spacing={1}>
        {Array.from({ length: rowCount }, (_, index) => (
          <Skeleton key={`row-${index}`} variant="rounded" height={40} />
        ))}
      </Stack>
    </Box>
  );
}

function format(template: string, values: Record<string, string | number> = {}): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => String(values[key] ?? ""));
}

export default function DataTable<R extends GridValidRowModel>({
  rows,
  columns,
  loading,
  onRowClick,
  height = 560,
  ariaLabel,
  loadingRows = 6,
}: DataTableProps<R>) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const text = (key: string, values?: Record<string, string | number>) =>
    format(uiKitText(language, key) ?? key, values);

  const localeText: Partial<GridLocaleText> = {
    noRowsLabel: t("common.empty"),
    footerTotalRows: t("common.total"),
    footerRowSelected: (count) => text("dataGrid.selectedRows", { count }),
    footerTotalVisibleRows: (visibleCount, totalCount) =>
      text("dataGrid.totalVisibleRows", { visible: visibleCount, total: totalCount }),
    paginationRowsPerPage: text("dataGrid.rowsPerPage"),
    paginationDisplayedRows: ({ from, to, count }) =>
      count === -1
        ? text("dataGrid.displayedRowsMore", { from, to })
        : text("dataGrid.displayedRows", { from, to, count }),
    paginationItemAriaLabel: (type) => text(`dataGrid.pagination.${type}`),
    columnMenuLabel: text("dataGrid.columnMenuLabel"),
    columnMenuAriaLabel: (columnName) => text("dataGrid.columnMenuAriaLabel", { column: columnName }),
    columnMenuShowColumns: text("dataGrid.columnMenuShowColumns"),
    columnMenuManageColumns: text("dataGrid.columnMenuManageColumns"),
    columnMenuFilter: text("dataGrid.columnMenuFilter"),
    columnMenuHideColumn: text("dataGrid.columnMenuHideColumn"),
    columnMenuUnsort: text("dataGrid.columnMenuUnsort"),
    columnMenuSortAsc: text("dataGrid.columnMenuSortAsc"),
    columnMenuSortDesc: text("dataGrid.columnMenuSortDesc"),
    columnHeaderSortIconLabel: text("dataGrid.columnHeaderSortIconLabel"),
    filterPanelAddFilter: text("dataGrid.filterPanelAddFilter"),
    filterPanelRemoveAll: text("dataGrid.filterPanelRemoveAll"),
    filterPanelDeleteIconLabel: text("dataGrid.filterPanelDeleteIconLabel"),
    filterPanelLogicOperator: text("dataGrid.filterPanelLogicOperator"),
    filterPanelOperator: text("dataGrid.filterPanelOperator"),
    filterPanelOperatorAnd: text("dataGrid.filterPanelOperatorAnd"),
    filterPanelOperatorOr: text("dataGrid.filterPanelOperatorOr"),
    filterPanelColumns: text("dataGrid.filterPanelColumns"),
    filterPanelInputLabel: text("dataGrid.filterPanelInputLabel"),
    filterPanelInputPlaceholder: text("dataGrid.filterPanelInputPlaceholder"),
  };

  return (
    <Card
      sx={{ height, width: "100%", minWidth: 0, overflow: "hidden" }}
      aria-busy={loading || undefined}
    >
      {loading && rows.length === 0 ? (
        <TableSkeleton columns={columns.length} rows={loadingRows} height={height} />
      ) : (
        <DataGrid<R>
          rows={rows}
          columns={columns}
          loading={loading}
          aria-label={ariaLabel}
          disableRowSelectionOnClick
          onRowClick={(params) => onRowClick?.(params.row)}
          onCellKeyDown={(params, event) => {
            if (!onRowClick || !isRowActivationKey(event.key)) return;
            if (isInteractiveKeyboardTarget(event.target as { tagName?: string; role?: string | null })) return;
            event.preventDefault();
            onRowClick(params.row);
          }}
          pageSizeOptions={[10, 20, 50]}
          initialState={{ pagination: { paginationModel: { pageSize: 20, page: 0 } } }}
          localeText={localeText}
          sx={{ minWidth: 0 }}
        />
      )}
    </Card>
  );
}
