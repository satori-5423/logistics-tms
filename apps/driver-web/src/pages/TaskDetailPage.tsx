import { useEffect, useState } from "react";
import { Alert, Box, Button, Card, CardContent, Chip, Divider, Stack, Typography } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { formatDate, formatDateTime } from "@logistics/i18n";
import { Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "../components.tsx";
import { useOfflineQueue } from "../features/offline/OfflineQueueContext.tsx";
import EventReportDialog from "../features/tasks/EventReportDialog.tsx";
import ExpensesSection from "../features/tasks/ExpensesSection.tsx";
import MessagesSection from "../features/tasks/MessagesSection.tsx";
import PodCaptureDialog from "../features/tasks/PodCaptureDialog.tsx";

export default function TaskDetailPage() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const navigate = useNavigate();
  const { waybillNo } = useParams({ from: "/tasks/$waybillNo" });
  const queryClient = useQueryClient();
  const [reporting, setReporting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { pendingCount, offline, syncNow } = useOfflineQueue();

  useEffect(() => {
    if (!offline) void syncNow();
  }, [offline, syncNow]);

  const detail = useQuery({
    queryKey: ["driver", "waybill", waybillNo],
    queryFn: () => api.driver.waybill(waybillNo),
  });

  if (detail.isLoading) return <LoadingBlock />;
  if (detail.isError) return <ErrorBlock error={detail.error} />;
  if (!detail.data) return null;

  const { waybill, events, pods } = detail.data;

  return (
    <Page
      title={`${t("tasks.detailTitle")} ${waybill.waybillNo}`}
      actions={
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          {pendingCount > 0 ? (
            <Chip size="small" color="warning" label={t("offline.pending", { count: pendingCount })} />
          ) : null}
          <Button variant="outlined" onClick={() => setReporting(true)}>
            {t("tasks.eventReport")}
          </Button>
          <Button variant="contained" onClick={() => setCapturing(true)}>
            {t("tasks.podCapture")}
          </Button>
          <Button onClick={() => void navigate({ to: "/tasks" })}>{t("actions.back")}</Button>
        </Stack>
      }
    >
      {notice ? (
        <Alert severity="success" onClose={() => setNotice(null)}>
          {t(notice)}
        </Alert>
      ) : null}
      <Card>
        <CardContent>
          <Stack spacing={1.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {waybill.waybillNo}
              </Typography>
              <StatusChip status={waybill.status} />
            </Stack>
            <Typography variant="body2">
              {waybill.originCity} - {waybill.destinationCity}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("tasks.estimated")}:{" "}
              {waybill.estimatedDelivery
                ? formatDate(waybill.estimatedDelivery, { locale: i18n.language })
                : t("tasks.noEstimated")}
            </Typography>
          </Stack>
        </CardContent>
      </Card>

      <MessagesSection waybillNo={waybillNo} />

      <ExpensesSection waybillNo={waybillNo} />

      <Card>
        <CardContent>
          <Typography variant="subtitle2" gutterBottom>
            {t("tasks.events")}
          </Typography>
          <Divider sx={{ mb: 2 }} />
          {events.length === 0 ? (
            <EmptyBlock title={t("tasks.noEvents")} />
          ) : (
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
                      {formatDateTime(event.occurredAt, { locale: i18n.language })}
                    </Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle2" gutterBottom>
            {t("tasks.pods")}
          </Typography>
          <Divider sx={{ mb: 2 }} />
          {pods.length === 0 ? (
            <EmptyBlock title={t("tasks.noPods")} />
          ) : (
            <Stack spacing={1}>
              {pods.map((pod) => (
                <Box key={pod.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Chip size="small" variant="outlined" label={t(`tasks.podKind.${pod.kind}`)} />
                    <Typography variant="body2" sx={{ flexGrow: 1, minWidth: 120 }}>
                      {pod.note ?? "-"}
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                    {pod.receivedBy ? (
                      <Typography variant="caption" color="text.secondary">
                        {t("tasks.receivedBy")}: {pod.receivedBy}
                      </Typography>
                    ) : null}
                    <Typography variant="caption" color="text.secondary">
                      {t("tasks.capturedAt")}:{" "}
                      {pod.capturedAt
                        ? formatDateTime(pod.capturedAt, { locale: i18n.language })
                        : "-"}
                    </Typography>
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>

      {reporting ? (
        <EventReportDialog
          waybillNo={waybillNo}
          onClose={() => setReporting(false)}
          onReported={(result) => {
            setReporting(false);
            setNotice(result === "queued" ? "offline.queuedNotice" : "tasks.eventReported");
            if (result === "sent") {
              void queryClient.invalidateQueries({ queryKey: ["driver", "waybill", waybillNo] });
            }
          }}
        />
      ) : null}

      {capturing ? (
        <PodCaptureDialog
          waybillNo={waybillNo}
          onClose={() => setCapturing(false)}
          onCaptured={(result) => {
            setCapturing(false);
            setNotice(result === "queued" ? "offline.queuedNotice" : "tasks.podCaptured");
            if (result === "sent") {
              void queryClient.invalidateQueries({ queryKey: ["driver", "waybill", waybillNo] });
            }
          }}
        />
      ) : null}
    </Page>
  );
}
