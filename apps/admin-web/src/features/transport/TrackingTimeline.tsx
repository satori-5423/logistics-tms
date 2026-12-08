import { Box, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { TrackingEvent } from "@logistics/contracts";
import { EmptyState, StatusChip } from "@logistics/ui-kit";
import { sortTrackingEventsDesc } from "./tracking.ts";

function markerColor(status: string): string {
  if (status === "DELIVERED") return "success.main";
  if (status === "EXCEPTION") return "error.main";
  return "primary.main";
}

export interface TrackingTimelineProps {
  events: TrackingEvent[];
}

export default function TrackingTimeline({ events }: TrackingTimelineProps) {
  const { t, i18n } = useTranslation();
  const ordered = sortTrackingEventsDesc(events);

  if (ordered.length === 0) {
    return (
      <EmptyState
        title={t("transport.noEvents")}
        description={t("transport.noEventsHint")}
        minHeight={140}
      />
    );
  }

  return (
    <Stack role="list" aria-label={t("transport.timeline")}>
      {ordered.map((event, index) => {
        const isLast = index === ordered.length - 1;
        return (
          <Stack key={event.id} role="listitem" direction="row" spacing={1.5}>
            <Stack alignItems="center" sx={{ width: 16, flexShrink: 0 }}>
              <Box
                sx={{
                  mt: 0.75,
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  bgcolor: markerColor(event.status),
                }}
              />
              {isLast ? null : (
                <Box sx={{ flexGrow: 1, width: 2, bgcolor: "divider", mt: 0.5 }} />
              )}
            </Stack>
            <Box sx={{ minWidth: 0, pb: isLast ? 0 : 2.5 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <StatusChip status={event.status} />
                <Typography variant="caption" color="text.secondary">
                  {new Date(event.occurredAt).toLocaleString(i18n.language)}
                </Typography>
              </Stack>
              {event.location ? (
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {event.location}
                </Typography>
              ) : null}
              {event.note ? (
                <Typography variant="body2" color="text.secondary">
                  {event.note}
                </Typography>
              ) : null}
            </Box>
          </Stack>
        );
      })}
    </Stack>
  );
}
