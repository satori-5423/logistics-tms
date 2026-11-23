import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DockAppointment } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { EmptyState } from "@logistics/ui-kit";

export interface AppointmentListProps {
  items: DockAppointment[];
  warehouseNames: Record<string, string>;
  busyId: string | null;
  onCancel: (appointment: DockAppointment) => void;
}

export default function AppointmentList({
  items,
  warehouseNames,
  busyId,
  onCancel,
}: AppointmentListProps) {
  const { t, i18n } = useTranslation();

  if (items.length === 0) {
    return <EmptyState title={t("appointments.empty")} minHeight={160} />;
  }

  return (
    <Stack spacing={1}>
      {items.map((appointment) => {
        const booked = appointment.status === "BOOKED";
        return (
          <Box key={appointment.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              alignItems={{ xs: "flex-start", sm: "center" }}
              flexWrap="wrap"
              useFlexGap
            >
              <Box sx={{ flexGrow: 1, minWidth: 200 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle2">
                    {warehouseNames[appointment.warehouseId] ?? appointment.warehouseId}
                  </Typography>
                  <Chip size="small" variant="outlined" label={appointment.dockCode} />
                  <Chip
                    size="small"
                    variant="outlined"
                    color={booked ? "success" : "default"}
                    label={t(`appointments.status.${appointment.status}`)}
                  />
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {formatDateTime(appointment.startsAt, { locale: i18n.language })} -{" "}
                  {formatDateTime(appointment.endsAt, { locale: i18n.language })}
                </Typography>
                {appointment.carrierName || appointment.waybillNo ? (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {[appointment.carrierName, appointment.waybillNo].filter(Boolean).join(" / ")}
                  </Typography>
                ) : null}
              </Box>
              {booked ? (
                <Button
                  size="small"
                  color="error"
                  disabled={busyId === appointment.id}
                  onClick={() => onCancel(appointment)}
                >
                  {t("appointments.cancel")}
                </Button>
              ) : null}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
