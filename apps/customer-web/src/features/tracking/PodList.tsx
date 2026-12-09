import { useMutation, useQuery } from "@tanstack/react-query";
import { Box, Button, Card, CardContent, Chip, Stack, Typography } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { useTranslation } from "react-i18next";
import type { Pod } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { downloadBlob } from "./download.ts";
import { podDownloadFilename } from "./pod.ts";

export default function PodList({ waybillNo }: { waybillNo: string }) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();

  const pods = useQuery({
    queryKey: ["tracking", waybillNo, "pods"],
    queryFn: () => api.tracking.listPods(waybillNo),
  });

  const download = useMutation({
    mutationFn: async (pod: Pod) => ({
      pod,
      blob: await api.tracking.downloadPod(waybillNo, pod.fileId),
    }),
    onSuccess: ({ pod, blob }) => downloadBlob(podDownloadFilename(pod, blob.type), blob),
  });

  const items = pods.data?.items ?? [];

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle2" gutterBottom>
          {t("tracking.pods")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t("tracking.podsHint")}
        </Typography>

        {pods.isError ? (
          <ErrorBlock error={pods.error} />
        ) : pods.isLoading ? (
          <LoadingBlock height={100} />
        ) : items.length === 0 ? (
          <EmptyState title={t("tracking.noPods")} minHeight={120} />
        ) : (
          <Stack spacing={1}>
            {items.map((pod) => (
              <Box
                key={pod.id}
                sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
              >
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Chip size="small" variant="outlined" label={t(`tracking.podKind.${pod.kind}`)} />
                  <Typography variant="body2" sx={{ flexGrow: 1, minWidth: 120 }}>
                    {pod.note ?? "-"}
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<DownloadIcon />}
                    onClick={() => download.mutate(pod)}
                    disabled={download.isPending}
                  >
                    {t("tracking.downloadPod")}
                  </Button>
                </Stack>
                <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                  {pod.receivedBy ? (
                    <Typography variant="caption" color="text.secondary">
                      {t("tracking.podReceivedBy")}: {pod.receivedBy}
                    </Typography>
                  ) : null}
                  <Typography variant="caption" color="text.secondary">
                    {t("tracking.podCapturedAt")}:{" "}
                    {formatDateTime(pod.capturedAt ?? pod.createdAt, { locale: i18n.language })}
                  </Typography>
                </Stack>
              </Box>
            ))}
          </Stack>
        )}

        {download.isError ? <ErrorBlock error={download.error} /> : null}
      </CardContent>
    </Card>
  );
}
