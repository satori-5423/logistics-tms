import { useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock } from "../../components.tsx";
import {
  TRACKING_EVENT_STATUSES,
  toTrackingEventInput,
  validateTrackingDraft,
  type TrackingDraftError,
  type TrackingEventDraft,
} from "./tracking.ts";

export interface TrackingEventFormProps {
  waybillNo: string;
}

export default function TrackingEventForm({ waybillNo }: TrackingEventFormProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const [draftError, setDraftError] = useState<TrackingDraftError | null>(null);

  const mutation = useMutation({
    mutationFn: async (draft: TrackingEventDraft) => {
      const input = toTrackingEventInput(draft);
      if (!input) throw new Error("invalid tracking event draft");
      return api.tracking.addEvent(input);
    },
    onSuccess: async () => {
      setStatus("");
      setLocation("");
      setNote("");
      setDraftError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tracking", waybillNo] }),
        queryClient.invalidateQueries({ queryKey: ["waybills"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
    },
  });

  function submit(): void {
    const draft: TrackingEventDraft = { waybillNo, status, location, note };
    const error = validateTrackingDraft(draft);
    setDraftError(error);
    if (error !== null) return;
    mutation.mutate(draft);
  }

  function clearFeedback(): void {
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Stack
      component="form"
      spacing={2}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <TextField
        select
        required
        size="small"
        label={t("transport.status")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setDraftError(null);
          clearFeedback();
        }}
        error={draftError === "statusRequired"}
        helperText={draftError === "statusRequired" ? t("transport.errors.statusRequired") : undefined}
      >
        {TRACKING_EVENT_STATUSES.map((option) => (
          <MenuItem key={option} value={option}>
            {t(`status.${option}`)}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        size="small"
        label={t("transport.location")}
        placeholder={t("transport.locationPlaceholder")}
        value={location}
        onChange={(event) => {
          setLocation(event.target.value);
          clearFeedback();
        }}
        slotProps={{ htmlInput: { maxLength: 200 } }}
      />
      <TextField
        size="small"
        multiline
        minRows={2}
        label={t("transport.note")}
        placeholder={t("transport.notePlaceholder")}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
          clearFeedback();
        }}
        slotProps={{ htmlInput: { maxLength: 1000 } }}
      />
      {mutation.isError ? <ErrorBlock error={mutation.error} /> : null}
      {mutation.isSuccess ? <Alert severity="success">{t("transport.reported")}</Alert> : null}
      <Button type="submit" variant="contained" disabled={mutation.isPending}>
        {t("transport.submitEvent")}
      </Button>
    </Stack>
  );
}
