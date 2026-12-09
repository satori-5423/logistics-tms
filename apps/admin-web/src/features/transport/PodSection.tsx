import { useRef, useState } from "react";
import DownloadIcon from "@mui/icons-material/Download";
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PodKindSchema, type Pod, type PodKind } from "@logistics/contracts";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { downloadBlob } from "./download.ts";
import { isForbidden } from "./errors.ts";
import { podDownloadFilename } from "./pod.ts";

const POD_KINDS: readonly PodKind[] = PodKindSchema.options;

export interface PodSectionProps {
  waybillNo: string;
  canWrite: boolean;
}

export default function PodSection({ waybillNo, canWrite }: PodSectionProps) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<PodKind>("PHOTO");
  const [note, setNote] = useState("");
  const [receivedBy, setReceivedBy] = useState("");
  const [fileError, setFileError] = useState(false);
  const [uploaded, setUploaded] = useState(false);

  const pods = useQuery({
    queryKey: ["tracking", waybillNo, "pods"],
    queryFn: () => api.tracking.listPods(waybillNo),
  });

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("pod file required");
      return api.tracking.uploadPod(waybillNo, {
        file,
        filename: file.name,
        kind,
        note: note.trim() || undefined,
        receivedBy: receivedBy.trim() || undefined,
      });
    },
    onSuccess: async () => {
      setUploaded(true);
      setFile(null);
      setKind("PHOTO");
      setNote("");
      setReceivedBy("");
      setFileError(false);
      if (fileInput.current) fileInput.current.value = "";
      await queryClient.invalidateQueries({ queryKey: ["tracking", waybillNo, "pods"] });
    },
  });

  const download = useMutation({
    mutationFn: async (pod: Pod) => ({
      pod,
      blob: await api.tracking.downloadPod(waybillNo, pod.fileId),
    }),
    onSuccess: ({ pod, blob }) => downloadBlob(podDownloadFilename(pod, blob.type), blob),
  });

  function submit(): void {
    setUploaded(false);
    if (!file) {
      setFileError(true);
      return;
    }
    setFileError(false);
    upload.mutate();
  }

  const items = pods.data?.items ?? [];

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="subtitle2" gutterBottom>
          {t("transport.pods")}
        </Typography>
        {canWrite ? (
          <Typography variant="caption" color="text.secondary">
            {t("transport.podUploadHint")}
          </Typography>
        ) : null}
      </Box>

      {pods.isError ? (
        isForbidden(pods.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={pods.error} />
        )
      ) : pods.isLoading ? (
        <LoadingBlock height={100} />
      ) : items.length === 0 ? (
        <EmptyState
          title={t("transport.noPods")}
          description={canWrite ? t("transport.noPodsHint") : undefined}
          minHeight={120}
        />
      ) : (
        <Stack spacing={1}>
          {items.map((pod) => (
            <Box
              key={pod.id}
              sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
            >
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Chip
                  size="small"
                  variant="outlined"
                  label={t(`transport.podKind.${pod.kind}`)}
                />
                <Typography variant="body2" sx={{ flexGrow: 1, minWidth: 120 }}>
                  {pod.note ?? "-"}
                </Typography>
                <Button
                  size="small"
                  startIcon={<DownloadIcon />}
                  onClick={() => download.mutate(pod)}
                  disabled={download.isPending}
                >
                  {t("transport.download")}
                </Button>
              </Stack>
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                {pod.receivedBy ? (
                  <Typography variant="caption" color="text.secondary">
                    {t("transport.receivedBy")}: {pod.receivedBy}
                  </Typography>
                ) : null}
                <Typography variant="caption" color="text.secondary">
                  {new Date(pod.createdAt).toLocaleString(i18n.language)}
                </Typography>
              </Stack>
            </Box>
          ))}
        </Stack>
      )}

      {download.isError ? <ErrorBlock error={download.error} /> : null}

      {canWrite ? (
        <Card variant="outlined" sx={{ p: 1.5 }}>
          <Typography variant="subtitle2" gutterBottom>
            {t("transport.podUpload")}
          </Typography>
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
              <Button
                component="label"
                variant="outlined"
                size="small"
                sx={{ maxWidth: 240, justifyContent: "flex-start" }}
              >
                <Box
                  component="span"
                  sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {file ? file.name : t("transport.chooseFile")}
                </Box>
                <input
                  ref={fileInput}
                  hidden
                  type="file"
                  accept="image/*,application/pdf"
                  onClick={(event) => {
                    (event.currentTarget as HTMLInputElement).value = "";
                  }}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setFileError(false);
                    setUploaded(false);
                  }}
                />
              </Button>
              <TextField
                select
                size="small"
                label={t("transport.podKindLabel")}
                value={kind}
                onChange={(event) => setKind(event.target.value as PodKind)}
                sx={{ minWidth: 140 }}
              >
                {POD_KINDS.map((option) => (
                  <MenuItem key={option} value={option}>
                    {t(`transport.podKind.${option}`)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                size="small"
                label={t("transport.receivedBy")}
                value={receivedBy}
                onChange={(event) => setReceivedBy(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 120 } }}
                sx={{ minWidth: 160 }}
              />
            </Stack>
            <TextField
              size="small"
              multiline
              minRows={2}
              label={t("transport.note")}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
            />
            {fileError ? (
              <Typography variant="caption" color="error">
                {t("transport.errors.podFileRequired")}
              </Typography>
            ) : null}
            {upload.isError ? <ErrorBlock error={upload.error} /> : null}
            <Button variant="contained" size="small" onClick={submit} disabled={upload.isPending}>
              {t("transport.upload")}
            </Button>
          </Stack>
        </Card>
      ) : null}

      {uploaded ? <Alert severity="success">{t("transport.podUploaded")}</Alert> : null}
    </Stack>
  );
}
