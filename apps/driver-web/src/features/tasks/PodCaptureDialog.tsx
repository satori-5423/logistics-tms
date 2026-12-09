import { useRef, useState, type FormEvent } from "react";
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
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PodKind } from "@logistics/contracts";
import { ErrorBlock } from "../../components.tsx";
import {
  useOfflineQueue,
  type DeliveryResult,
} from "../offline/OfflineQueueContext.tsx";
import {
  EMPTY_POD_FORM,
  POD_KINDS,
  formatFileSize,
  podFileProblem,
  podInput,
  type PodForm,
} from "./pod-form.ts";

export interface PodCaptureDialogProps {
  waybillNo: string;
  onClose: () => void;
  onCaptured: (result: DeliveryResult) => void;
}

export default function PodCaptureDialog({ waybillNo, onClose, onCaptured }: PodCaptureDialogProps) {
  const { t, i18n } = useTranslation();
  const { submitPod } = useOfflineQueue();
  const fileInput = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<PodForm>(EMPTY_POD_FORM);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function set<K extends keyof PodForm>(field: K, value: PodForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function chooseFile(selected: File | null) {
    setFile(selected);
    const issue = podFileProblem(selected);
    setProblem(
      issue === "type"
        ? t("tasks.podFileType")
        : issue === "size"
          ? t("tasks.podFileTooLarge")
          : null,
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = podFileProblem(file);
    if (issue === "required") {
      setProblem(t("tasks.podFileRequired"));
      return;
    }
    if (issue === "type") {
      setProblem(t("tasks.podFileType"));
      return;
    }
    if (issue === "size") {
      setProblem(t("tasks.podFileTooLarge"));
      return;
    }
    setProblem(null);
    setSaving(true);
    setError(null);
    try {
      const result = await submitPod(waybillNo, podInput(file!, form));
      onCaptured(result);
    } catch (value) {
      setError(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t("tasks.podCaptureTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Button component="label" variant="outlined" sx={{ alignSelf: "flex-start" }}>
              {t("tasks.podChooseFile")}
              <input
                ref={fileInput}
                hidden
                type="file"
                accept="image/*,application/pdf"
                capture="environment"
                onClick={(event) => {
                  (event.currentTarget as HTMLInputElement).value = "";
                }}
                onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              />
            </Button>
            {file ? (
              <Typography variant="caption" color="text.secondary">
                {file.name} ({formatFileSize(file.size, i18n.language)})
              </Typography>
            ) : null}
            <TextField
              select
              label={t("tasks.podKindLabel")}
              value={form.kind}
              onChange={(event) => set("kind", event.target.value as PodKind)}
              fullWidth
            >
              {POD_KINDS.map((kind) => (
                <MenuItem key={kind} value={kind}>
                  {t(`tasks.podKind.${kind}`)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("tasks.podNote")}
              value={form.note}
              onChange={(event) => set("note", event.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              label={t("tasks.podReceivedBy")}
              value={form.receivedBy}
              onChange={(event) => set("receivedBy", event.target.value)}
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
            {saving ? t("tasks.saving") : t("tasks.podCapture")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
