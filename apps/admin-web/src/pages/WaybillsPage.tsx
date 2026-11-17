import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Alert, Button, ToggleButton, ToggleButtonGroup } from "@mui/material";
import type { GridColDef } from "@mui/x-data-grid";
import type { Waybill } from "@logistics/contracts";
import { DataTable, Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import { isForbidden } from "../features/transport/errors.ts";
import BolDialog from "../features/transport/BolDialog.tsx";
import WaybillAlertsPanel from "../features/transport/WaybillAlertsPanel.tsx";
import WaybillBoard from "../features/transport/WaybillBoard.tsx";
import WaybillDetailDrawer from "../features/transport/WaybillDetailDrawer.tsx";

export default function WaybillsPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [selectedWaybillNo, setSelectedWaybillNo] = useState<string | null>(null);
  const [bolWaybill, setBolWaybill] = useState<Waybill | null>(null);
  const [view, setView] = useState<"table" | "board" | "alerts">("table");
  const waybills = useQuery({ queryKey: ["waybills"], queryFn: () => api.waybills.list() });
  const forbidden = isForbidden(waybills.error);
  const selected =
    waybills.data?.items.find((item) => item.waybillNo === selectedWaybillNo) ?? null;

  const columns: GridColDef<Waybill>[] = [
    { field: "waybillNo", headerName: t("transport.waybillNo"), width: 180 },
    { field: "carrierName", headerName: t("transport.carrier"), flex: 1, minWidth: 150 },
    { field: "originCity", headerName: t("transport.origin"), width: 140 },
    { field: "destinationCity", headerName: t("transport.destination"), width: 140 },
    {
      field: "status",
      headerName: t("orders.status"),
      width: 160,
      renderCell: (params) => <StatusChip status={params.row.status} />,
    },
    { field: "estimatedDelivery", headerName: t("transport.estimated"), width: 150 },
    {
      field: "detail",
      headerName: t("transport.detail"),
      width: 120,
      sortable: false,
      filterable: false,
      renderCell: (params) => (
        <Button
          size="small"
          onClick={(event) => {
            event.stopPropagation();
            setSelectedWaybillNo(params.row.waybillNo);
          }}
        >
          {t("transport.openDetail")}
        </Button>
      ),
    },
  ];

  return (
    <Page
      title={t("transport.title")}
      subtitle={t("transport.subtitle")}
      actions={
        forbidden ? undefined : (
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            onChange={(_event, next) => {
              if (next === "table" || next === "board" || next === "alerts") setView(next);
            }}
          >
            <ToggleButton value="table">{t("transport.tableView")}</ToggleButton>
            <ToggleButton value="board">{t("transport.boardView")}</ToggleButton>
            <ToggleButton value="alerts">{t("transport.alertsView")}</ToggleButton>
          </ToggleButtonGroup>
        )
      }
    >
      {forbidden ? (
        <Alert severity="warning">{t("common.noPermission")}</Alert>
      ) : waybills.isError ? (
        <ErrorBlock error={waybills.error} />
      ) : waybills.isLoading ? (
        <LoadingBlock />
      ) : view === "alerts" ? (
        <WaybillAlertsPanel onOpen={(waybillNo) => setSelectedWaybillNo(waybillNo)} />
      ) : view === "table" ? (
        <DataTable
          rows={waybills.data?.items ?? []}
          columns={columns}
          onRowClick={(row) => setSelectedWaybillNo(row.waybillNo)}
        />
      ) : (
        <WaybillBoard
          waybills={waybills.data?.items ?? []}
          onOpen={(waybill) => setSelectedWaybillNo(waybill.waybillNo)}
        />
      )}
      {forbidden ? null : (
        <WaybillDetailDrawer
          waybill={selected}
          onClose={() => setSelectedWaybillNo(null)}
          onOpenBol={setBolWaybill}
        />
      )}
      {bolWaybill ? (
        <BolDialog open waybill={bolWaybill} onClose={() => setBolWaybill(null)} />
      ) : null}
    </Page>
  );
}
