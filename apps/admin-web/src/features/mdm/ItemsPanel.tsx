import { useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Item } from "@logistics/contracts";
import { DataTable } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import BarcodeDialog from "./BarcodeDialog.tsx";
import { isForbidden } from "./errors.ts";
import MdmErrorAlert from "./MdmErrorAlert.tsx";

export default function ItemsPanel() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [target, setTarget] = useState<Item | null>(null);

  const items = useQuery({
    queryKey: ["items", { page: 1, pageSize: 100 }],
    queryFn: () => api.mdm.listItems({ page: 1, pageSize: 100 }),
  });

  const columns: GridColDef<Item>[] = [
    { field: "sku", headerName: t("mdm.items.sku"), width: 180 },
    { field: "name", headerName: t("mdm.name"), flex: 1, minWidth: 200 },
    { field: "unit", headerName: t("mdm.items.unit"), width: 120 },
    {
      field: "actions",
      headerName: t("mdm.items.actions"),
      width: 150,
      sortable: false,
      renderCell: (params) => (
        <Button size="small" onClick={() => setTarget(params.row)}>
          {t("mdm.items.barcode")}
        </Button>
      ),
    },
  ];

  return (
    <Stack spacing={2}>
      {items.isError ? (
        isForbidden(items.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <MdmErrorAlert error={items.error} />
        )
      ) : (
        <DataTable
          rows={items.data?.items ?? []}
          columns={columns}
          loading={items.isLoading || items.isFetching}
        />
      )}

      <BarcodeDialog
        open={target !== null}
        onClose={() => setTarget(null)}
        title={t("mdm.items.barcodeTitle")}
        heading={target?.name ?? ""}
        label={t("mdm.items.sku")}
        value={target?.sku ?? ""}
      />
    </Stack>
  );
}
