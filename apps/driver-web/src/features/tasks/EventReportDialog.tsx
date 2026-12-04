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
import type { TrackingEventStatus } from "@logistics/contracts";
import { ErrorBlock } from "../../components.tsx";
import {
  useOfflineQueue,
  type DeliveryResult,
} from "../offline/OfflineQueueContext.tsx";
import {
  EVENT_STATUSES,
  eventFormProblem,
  eventInput,
  initialEventForm,
  type EventForm,
} from "./event-form.ts";

export interface EventReportDialogProps {
  waybillNo: string;
  onClose: () => void;
  onReported: (result: DeliveryResult) => void;
}

export default function EventReportDialog({ waybillNo, onClose, onReported }: EventReportDialogProps) {
  const { t } = useTranslation();
  const { submitEvent } = useOfflineQueue();
  const [form, setForm] = useState<EventForm>(() => initialEventForm());
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function set<K extends keyof EventForm>(field: K, value: EventForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setProblem(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = eventFormProblem(form);
    if (issue === "occurredAt") {
      setProblem(t("tasks.eventOccurredAtInvalid"));
      return;
    }
    if (issue === "location") {
      setProblem(t("tasks.eventLocationTooLong"));
      return;
    }
    if (issue === "note") {
      setProblem(t("tasks.eventNoteTooLong"));
      return;
    }
    setProblem(null);
    setSaving(true);
    setError(null);
    try {
      const result = await submitEvent(waybillNo, eventInput(form));
      onReported(result);
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t("tasks.eventReportTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label={t("tasks.eventStatus")}
              value={form.status}
              onChange={(event) => set("status", event.target.value as TrackingEventStatus)}
              fullWidth
            >
              {EVENT_STATUSES.map((status) => (
                <MenuItem key={status} value={status}>
                  {t(`status.${status}`)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("tasks.eventLocation")}
              value={form.location}
              onChange={(event) => set("location", event.target.value)}
              fullWidth
            />
            <TextField
              label={t("tasks.eventNote")}
              value={form.note}
              onChange={(event) => set("note", event.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              type="datetime-local"
              label={t("tasks.eventOccurredAt")}
              value={form.occurredAt}
              onChange={(event) => set("occurredAt", event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              required
              fullWidth
            />
            {problem ? <Alert severity="error">{problem}</Alert> : null}
            {error ? <ErrorBlock error={error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {saving ? t("tasks.saving") : t("tasks.eventReport")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
