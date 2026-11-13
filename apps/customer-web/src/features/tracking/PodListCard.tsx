import { Box, Button, Card, CardContent, Chip, Stack, Typography } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { useTranslation } from "react-i18next";
import type { Pod } from "@logistics/contracts";
import { formatDateTime } from "@logistics/i18n";
import { EmptyState } from "@logistics/ui-kit";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";

export interface PodListCardProps {
  items: Pod[];
  loading: boolean;
  error: unknown;
  downloadError: unknown;
  downloading: boolean;
  onDownload: (pod: Pod) => void;
}

export default function PodListCard({
  items,
  loading,
  error,
  downloadError,
  downloading,
  onDownload,
}: PodListCardProps) {
  const { t, i18n } = useTranslation();

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle2" gutterBottom>
          {t("tracking.pods")}
        </Typography>
        {items.length > 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t("tracking.podsHint")}
          </Typography>
        ) : null}

        {error ? (
          <ErrorBlock error={error} />
        ) : loading ? (
          <LoadingBlock height={100} />
        ) : items.length === 0 ? (
          <EmptyState title={t("tracking.noPods")} minHeight={120} />
        ) : (
          <Stack spacing={1}>
            {items.map((pod) => (
              <Box key={pod.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Chip size="small" variant="outlined" label={t(`tracking.podKind.${pod.kind}`)} />
                  <Typography variant="body2" sx={{ flexGrow: 1, minWidth: 120 }}>
                    {pod.note ?? "-"}
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<DownloadIcon />}
                    onClick={() => onDownload(pod)}
                    disabled={downloading}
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

        {downloadError ? <ErrorBlock error={downloadError} /> : null}
      </CardContent>
    </Card>
  );
}
