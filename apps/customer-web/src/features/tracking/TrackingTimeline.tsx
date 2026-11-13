import { Box, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { TrackingEvent } from "@logistics/contracts";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";

export interface TrackingTimelineProps {
  events: TrackingEvent[] | undefined;
  loading: boolean;
  error: unknown;
}

export default function TrackingTimeline({ events, loading, error }: TrackingTimelineProps) {
  const { t, i18n } = useTranslation();

  if (error) {
    return <ErrorBlock error={error} overrides={{ NOT_FOUND: "tracking.notFound" }} />;
  }
  if (loading) {
    return <LoadingBlock height={120} />;
  }
  if (!events || events.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        {t("tracking.noEvents")}
      </Typography>
    );
  }

  return (
    <Stack spacing={1.5}>
      {events.map((event) => (
        <Stack key={event.id} direction="row" spacing={1.5} alignItems="flex-start">
          <Box
            sx={{
              mt: 0.6,
              width: 10,
              height: 10,
              borderRadius: "50%",
              flexShrink: 0,
              bgcolor: event.status === "DELIVERED" ? "success.main" : "primary.main",
            }}
          />
          <Box>
            <Typography variant="body2">
              {t(`status.${event.status}`, { defaultValue: event.status })}
              {event.location ? ` - ${event.location}` : ""}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {new Date(event.occurredAt).toLocaleString(i18n.language)}
            </Typography>
          </Box>
        </Stack>
      ))}
    </Stack>
  );
}
