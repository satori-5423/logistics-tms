import {
  Card,
  Chip,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { TrackingAlert } from "@logistics/api-client";
import { formatNumber } from "@logistics/i18n";

export interface AlertsTableProps {
  alerts: readonly TrackingAlert[];
  onOpen: (waybillNo: string) => void;
}

export default function AlertsTable({ alerts, onOpen }: AlertsTableProps) {
  const { t, i18n } = useTranslation();

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer
        sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}
      >
        <Table stickyHeader size="small" sx={{ minWidth: 820 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.waybillNo")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.alertKindLabel")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.alertLastStatus")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.alertLastLocation")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.alertSince")}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("transport.alertHours")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {alerts.map((alert, index) => (
              <TableRow
                key={`${alert.waybillNo}-${alert.kind}-${index}`}
                hover
                onClick={() => onOpen(alert.waybillNo)}
                sx={{ cursor: "pointer" }}
              >
                <TableCell>{alert.waybillNo}</TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={alert.kind === "STALE" ? "warning" : "error"}
                    label={t(`transport.alertKind.${alert.kind}`)}
                  />
                </TableCell>
                <TableCell>
                  {t(`status.${alert.lastStatus}`, { defaultValue: alert.lastStatus })}
                </TableCell>
                <TableCell>{alert.lastLocation ?? "-"}</TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  {new Date(alert.since).toLocaleString(i18n.language)}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {t("transport.alertHoursValue", {
                    value: formatNumber(alert.hours, {
                      locale: i18n.language,
                      maximumFractionDigits: 1,
                    }),
                  })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
