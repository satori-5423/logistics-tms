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
import type { TemperatureAlert } from "@logistics/api-client";
import { formatTemperature } from "./temperature.ts";

export interface TemperatureAlertsTableProps {
  alerts: readonly TemperatureAlert[];
  onOpen: (waybillNo: string) => void;
}

export default function TemperatureAlertsTable({ alerts, onOpen }: TemperatureAlertsTableProps) {
  const { t, i18n } = useTranslation();

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
        <Table stickyHeader size="small" sx={{ minWidth: 960 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.waybillNo")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                {t("transport.temperatureAlertDirection")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("transport.temperatureAlertCelsius")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("transport.temperatureAlertThreshold")}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.temperatureAlertRecordedAt")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("transport.temperatureAlertLocation")}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {alerts.map((alert) => (
              <TableRow
                key={alert.id}
                hover
                onClick={() => onOpen(alert.waybillNo)}
                sx={{ cursor: "pointer" }}
              >
                <TableCell>{alert.waybillNo}</TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={alert.direction === "HIGH" ? "error" : "info"}
                    label={t(`transport.temperatureDirection.${alert.direction}`)}
                  />
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {t("transport.temperatureCelsiusValue", {
                    value: formatTemperature(alert.celsius, i18n.language),
                  })}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {t("transport.temperatureRangeValue", {
                    min: formatTemperature(alert.minC, i18n.language),
                    max: formatTemperature(alert.maxC, i18n.language),
                  })}
                </TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  {new Date(alert.recordedAt).toLocaleString(i18n.language)}
                </TableCell>
                <TableCell>{alert.location ?? "-"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
