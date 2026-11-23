import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DockAppointment } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  EMPTY_APPOINTMENT_FORM,
  appointmentInput,
  appointmentIssue,
  type AppointmentForm,
} from "./appointment-form.ts";

export interface CreateAppointmentDialogProps {
  warehouses: Array<{ id: string; code: string; name: string; city: string }>;
  onClose: () => void;
  onCreated: (appointment: DockAppointment) => void;
}

const ISSUE_KEYS: Record<string, string> = {
  warehouse: "appointments.requiredWarehouse",
  dock: "appointments.requiredDock",
  start: "appointments.requiredStart",
  end: "appointments.requiredEnd",
  range: "appointments.invalidRange",
};

export default function CreateAppointmentDialog({
  warehouses,
  onClose,
  onCreated,
}: CreateAppointmentDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [form, setForm] = useState<AppointmentForm>(EMPTY_APPOINTMENT_FORM);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function setField<Key extends keyof AppointmentForm>(field: Key, value: AppointmentForm[Key]) {
    setForm((current) => ({ ...current, [field]: value }));
    setProblem(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = appointmentIssue(form);
    if (issue) {
      setProblem(t(ISSUE_KEYS[issue] ?? "appointments.invalidRange"));
      return;
    }
    setProblem(null);
    setSaving(true);
    setError(null);
    try {
      const appointment = await api.customer.appointments.create(appointmentInput(form));
      onCreated(appointment);
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t("appointments.createTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label={t("appointments.warehouse")}
              value={form.warehouseId}
              onChange={(event) => setField("warehouseId", event.target.value)}
              required
              fullWidth
            >
              {warehouses.map((warehouse) => (
                <MenuItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} - {warehouse.name} ({warehouse.city})
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("appointments.dockCode")}
              value={form.dockCode}
              onChange={(event) => setField("dockCode", event.target.value)}
              required
              fullWidth
            />
            <TextField
              type="datetime-local"
              label={t("appointments.startsAt")}
              value={form.startsAt}
              onChange={(event) => setField("startsAt", event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              required
              fullWidth
            />
            <TextField
              type="datetime-local"
              label={t("appointments.endsAt")}
              value={form.endsAt}
              onChange={(event) => setField("endsAt", event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              required
              fullWidth
            />
            <TextField
              label={t("appointments.carrierName")}
              value={form.carrierName}
              onChange={(event) => setField("carrierName", event.target.value)}
              fullWidth
            />
            <TextField
              label={t("appointments.waybillNo")}
              value={form.waybillNo}
              onChange={(event) => setField("waybillNo", event.target.value)}
              fullWidth
            />
            {problem ? <Alert severity="error">{problem}</Alert> : null}
            {error ? (
              <ErrorBlock error={error} overrides={{ CONFLICT: "appointments.conflict" }} />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {t("actions.create")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
