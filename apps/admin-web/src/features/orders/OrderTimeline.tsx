import { Alert, Box, Card, CardContent, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { OrderTimelineEntry } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { StatusChip } from "@logistics/ui-kit";
import { LoadingBlock } from "../../components.tsx";
import ApiErrorAlert from "./ApiErrorAlert.tsx";
import { isForbidden } from "./lib.ts";
import { sortTimeline } from "./timeline.ts";

export interface OrderTimelineProps {
  entries: readonly OrderTimelineEntry[];
  loading: boolean;
  error: unknown;
}

/** Read-only audit timeline shown on the order detail page. */
export default function OrderTimeline({ entries, loading, error }: OrderTimelineProps) {
  const { t, i18n } = useTranslation();

  const body = error ? (
    isForbidden(error) ? (
      <Alert severity="warning">{t("common.noPermission")}</Alert>
    ) : (
      <ApiErrorAlert error={error} />
    )
  ) : loading ? (
    <LoadingBlock height={120} />
  ) : entries.length === 0 ? (
    <Typography variant="body2" color="text.secondary">
      {t("orders.timeline.empty")}
    </Typography>
  ) : (
    <Stack spacing={1.5}>
      {sortTimeline(entries).map((entry) => (
        <Stack
          key={`${entry.type}-${entry.revision ?? 0}-${entry.createdAt}`}
          direction="row"
          spacing={1.5}
          alignItems="flex-start"
        >
          <Box
            sx={{
              mt: 0.6,
              width: 10,
              height: 10,
              borderRadius: "50%",
              flexShrink: 0,
              bgcolor: entry.type === "CREATED" ? "primary.main" : "success.main",
            }}
          />
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {entry.type === "CREATED"
                  ? t("orders.timeline.created")
                  : t("orders.timeline.revision", { revision: entry.revision })}
              </Typography>
              {entry.type === "REVISION" ? <StatusChip status={entry.status} /> : null}
            </Stack>
            <Typography variant="caption" color="text.secondary" component="div">
              {formatDateTime(entry.createdAt, { locale: i18n.language })}
            </Typography>
            {entry.type === "REVISION" ? (
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                <Typography variant="body2" color="text.secondary">
                  {t("orders.timeline.lines", { count: entry.lineCount })}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("orders.timeline.waybill", {
                    waybill: entry.waybillNo ?? t("orders.timeline.noWaybill"),
                  })}
                </Typography>
              </Stack>
            ) : null}
          </Box>
        </Stack>
      ))}
    </Stack>
  );

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle2" gutterBottom>
          {t("orders.timeline.title")}
        </Typography>
        {body}
      </CardContent>
    </Card>
  );
}
