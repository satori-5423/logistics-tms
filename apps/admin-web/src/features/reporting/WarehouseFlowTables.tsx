import {
  Card,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@logistics/i18n";
import type { WarehouseDwellRow, WarehouseFlowRow } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";

function warehouseName(warehouses: readonly Warehouse[], id: string): string {
  return warehouses.find((warehouse) => warehouse.id === id)?.name ?? id;
}

export interface WarehouseFlowTablesProps {
  rows: readonly WarehouseFlowRow[];
  dwell: readonly WarehouseDwellRow[];
  warehouses: readonly Warehouse[];
}

export default function WarehouseFlowTables({ rows, dwell, warehouses }: WarehouseFlowTablesProps) {
  const { t, i18n } = useTranslation();
  const totals = rows.reduce(
    (sum, row) => ({
      inbound: sum.inbound + row.inboundQuantity,
      outbound: sum.outbound + row.outboundQuantity,
      net: sum.net + row.netQuantity,
    }),
    { inbound: 0, outbound: 0, net: 0 },
  );

  return (
    <Stack spacing={2}>
      <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
        <Typography variant="subtitle2" sx={{ px: 2, pt: 2 }}>
          {t("reporting.warehouseFlowTable")}
        </Typography>
        <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
          <Table size="small" sx={{ minWidth: 760 }}>
            <TableHead>
              <TableRow>
                <TableCell>{t("reporting.date")}</TableCell>
                <TableCell>{t("reporting.warehouse")}</TableCell>
                <TableCell align="right">{t("reporting.inbound")}</TableCell>
                <TableCell align="right">{t("reporting.outbound")}</TableCell>
                <TableCell align="right">{t("reporting.net")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow key={`${row.date}-${row.warehouseId}-${index}`}>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{row.date}</TableCell>
                  <TableCell>{warehouseName(warehouses, row.warehouseId)}</TableCell>
                  <TableCell align="right">{row.inboundQuantity}</TableCell>
                  <TableCell align="right">{row.outboundQuantity}</TableCell>
                  <TableCell align="right">{row.netQuantity}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            {rows.length > 0 ? (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2}>{t("reporting.total")}</TableCell>
                  <TableCell align="right">{totals.inbound}</TableCell>
                  <TableCell align="right">{totals.outbound}</TableCell>
                  <TableCell align="right">{totals.net}</TableCell>
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        </TableContainer>
      </Card>

      <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
        <Typography variant="subtitle2" sx={{ px: 2, pt: 2 }}>
          {t("reporting.warehouseDwellTable")}
        </Typography>
        <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
          <Table size="small" sx={{ minWidth: 480 }}>
            <TableHead>
              <TableRow>
                <TableCell>{t("reporting.warehouse")}</TableCell>
                <TableCell align="right">{t("reporting.units")}</TableCell>
                <TableCell align="right">{t("reporting.averageDays")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {dwell.map((row, index) => (
                <TableRow key={`${row.warehouseId}-${index}`}>
                  <TableCell>{warehouseName(warehouses, row.warehouseId)}</TableCell>
                  <TableCell align="right">{row.units}</TableCell>
                  <TableCell align="right">
                    {formatNumber(row.averageDays, {
                      locale: i18n.language,
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>
    </Stack>
  );
}
