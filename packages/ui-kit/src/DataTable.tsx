import { DataGrid, type GridColDef, type GridValidRowModel } from "@mui/x-data-grid";
import { Card } from "@mui/material";
import { useTranslation } from "react-i18next";

export interface DataTableProps<R extends GridValidRowModel> {
  rows: R[];
  columns: GridColDef<R>[];
  loading?: boolean;
  onRowClick?: (row: R) => void;
  height?: number;
}

export default function DataTable<R extends GridValidRowModel>({
  rows,
  columns,
  loading,
  onRowClick,
  height = 560,
}: DataTableProps<R>) {
  const { t } = useTranslation();
  return (
    <Card sx={{ height, overflow: "hidden" }}>
      <DataGrid<R>
        rows={rows}
        columns={columns}
        loading={loading}
        disableRowSelectionOnClick
        onRowClick={(params) => onRowClick?.(params.row)}
        pageSizeOptions={[10, 20, 50]}
        initialState={{ pagination: { paginationModel: { pageSize: 20, page: 0 } } }}
        localeText={{
          noRowsLabel: t("common.empty"),
          footerTotalRows: t("common.total"),
        }}
      />
    </Card>
  );
}
