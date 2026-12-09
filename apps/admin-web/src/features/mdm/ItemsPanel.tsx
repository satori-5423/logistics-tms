import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  GlobalStyles,
  Stack,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Item } from "@logistics/contracts";
import { DataTable } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { tryEncodeCode128 } from "./barcode.ts";
import BarcodeSvg from "./BarcodeSvg.tsx";
import { isForbidden } from "./errors.ts";
import MdmErrorAlert from "./MdmErrorAlert.tsx";

const PRINT_ID = "sku-barcode-print";

export default function ItemsPanel() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [target, setTarget] = useState<Item | null>(null);

  const items = useQuery({
    queryKey: ["items", { page: 1, pageSize: 100 }],
    queryFn: () => api.mdm.listItems({ page: 1, pageSize: 100 }),
  });

  const modules = target ? tryEncodeCode128(target.sku) : null;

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

      <Dialog open={target !== null} onClose={() => setTarget(null)} fullWidth maxWidth="sm">
        <DialogTitle>{t("mdm.items.barcodeTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {modules ? (
              <Box id={PRINT_ID} sx={{ p: 2, bgcolor: "#fff", color: "#000", textAlign: "center" }}>
                <Typography variant="h6">{target?.name}</Typography>
                <Typography variant="body2">
                  {t("mdm.items.sku")}: {target?.sku}
                </Typography>
                <Box sx={{ my: 2 }}>
                  <BarcodeSvg modules={modules} />
                </Box>
                <Typography variant="body2" sx={{ letterSpacing: 2 }}>
                  {target?.sku}
                </Typography>
              </Box>
            ) : (
              <Alert severity="warning">{t("mdm.items.unsupported")}</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTarget(null)}>{t("actions.cancel")}</Button>
          <Button variant="contained" disabled={!modules} onClick={() => window.print()}>
            {t("mdm.items.print")}
          </Button>
        </DialogActions>
      </Dialog>

      {modules ? (
        <GlobalStyles
          styles={{
            "@media print": {
              "body *": { visibility: "hidden" },
              [`#${PRINT_ID}, #${PRINT_ID} *`]: { visibility: "visible" },
              [`#${PRINT_ID}`]: { position: "absolute", left: 0, top: 0, width: "100%" },
            },
          }}
        />
      ) : null}
    </Stack>
  );
}
