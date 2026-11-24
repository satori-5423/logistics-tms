import { useState } from "react";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DockAppointment } from "@logistics/api-client";
import { Page, useToast } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import AppointmentList from "../features/appointments/AppointmentList.tsx";
import CreateAppointmentDialog from "../features/appointments/CreateAppointmentDialog.tsx";
import { appointmentCreatedToast } from "../features/appointments/notice.ts";

export default function AppointmentsPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<DockAppointment | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const appointments = useQuery({
    queryKey: ["customer-appointments"],
    queryFn: () => api.customer.appointments.list(),
  });
  const catalog = useQuery({
    queryKey: ["customer-catalog"],
    queryFn: () => api.customer.catalog(),
    staleTime: 5 * 60 * 1000,
  });

  const warehouses = catalog.data?.warehouses ?? [];
  const warehouseNames = Object.fromEntries(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  const items = appointments.data?.items ?? [];

  async function cancel() {
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    setError(null);
    try {
      await api.customer.appointments.cancel(cancelTarget.id);
      await queryClient.invalidateQueries({ queryKey: ["customer-appointments"] });
      setCancelTarget(null);
      showToast({ message: t("appointments.cancelledNotice"), severity: "success" });
    } catch (value) {
      setError(value);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Page
      title={t("appointments.title")}
      subtitle={t("appointments.subtitle")}
      actions={
        <Button
          variant="contained"
          onClick={() => setCreating(true)}
          disabled={catalog.isLoading || warehouses.length === 0}
        >
          {t("appointments.addAppointment")}
        </Button>
      }
    >
      {error ? (
        <Box sx={{ mb: 2 }}>
          <ErrorBlock error={error} />
        </Box>
      ) : null}
      {appointments.isLoading || catalog.isLoading ? (
        <LoadingBlock />
      ) : appointments.isError ? (
        <ErrorBlock error={appointments.error} />
      ) : catalog.isError ? (
        <ErrorBlock error={catalog.error} />
      ) : (
        <AppointmentList
          items={items}
          warehouseNames={warehouseNames}
          busyId={busyId}
          onCancel={(appointment) => setCancelTarget(appointment)}
        />
      )}

      {creating ? (
        <CreateAppointmentDialog
          warehouses={warehouses}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            showToast(appointmentCreatedToast(t("appointments.createdNotice")));
            void queryClient.invalidateQueries({ queryKey: ["customer-appointments"] });
          }}
        />
      ) : null}

      <Dialog open={cancelTarget !== null} onClose={busyId ? undefined : () => setCancelTarget(null)}>
        <DialogTitle>{t("appointments.confirmCancelTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("appointments.confirmCancelBody", {
              dock: cancelTarget?.dockCode ?? "",
            })}
          </Typography>
          {error ? (
            <Box sx={{ mt: 2 }}>
              <ErrorBlock error={error} />
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelTarget(null)} disabled={busyId !== null}>
            {t("actions.cancel")}
          </Button>
          <Button color="error" variant="contained" onClick={() => void cancel()} disabled={busyId !== null}>
            {t("appointments.cancel")}
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}
