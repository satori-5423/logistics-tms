import { useState, type FormEvent } from "react";
import { Box, Button, Card, CardContent, Stack, TextField, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import BrandMark from "../features/branding/BrandMark.tsx";
import { useBranding } from "../features/branding/BrandingProvider.tsx";

export default function PublicTrackPage() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const { branding } = useBranding();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { waybillNo?: string };
  const waybillNo = params.waybillNo ?? "";
  const [input, setInput] = useState("");

  const result = useQuery({
    queryKey: ["public-tracking", waybillNo],
    queryFn: () => api.tracking.publicGet(waybillNo),
    enabled: Boolean(waybillNo),
    retry: false,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!input.trim()) return;
    void navigate({ to: "/track/$waybillNo", params: { waybillNo: input.trim() } });
  }

  return (
    <Page title={t("tracking.title")} subtitle={t("tracking.subtitle")}>
      <Stack spacing={1} sx={{ mb: 2 }}>
        <BrandMark size="large" variant="h6" />
        {branding.supportNote ? (
          <Typography variant="body2" color="text.secondary">
            {branding.supportNote}
          </Typography>
        ) : null}
      </Stack>
      <Card>
        <CardContent>
          <Box component="form" onSubmit={submit}>
            <Stack direction="row" spacing={1}>
              <TextField
                label={t("tracking.waybillNo")}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="WB-2026-000001"
                fullWidth
              />
              <Button type="submit" variant="contained">
                {t("tracking.search")}
              </Button>
            </Stack>
          </Box>
        </CardContent>
      </Card>

      {!waybillNo ? null : result.isLoading ? (
        <LoadingBlock />
      ) : result.isError ? (
        <ErrorBlock error={result.error} overrides={{ NOT_FOUND: "tracking.notFound" }} />
      ) : result.data ? (
        <Card>
          <CardContent>
            <Stack direction="row" spacing={3} flexWrap="wrap" sx={{ mb: 2 }}>
              <Stack>
                <Typography variant="caption" color="text.secondary">
                  {t("tracking.waybillNo")}
                </Typography>
                <Typography>{result.data.waybillNo}</Typography>
              </Stack>
              <Stack>
                <Typography variant="caption" color="text.secondary">
                  {t("orders.status")}
                </Typography>
                <StatusChip status={result.data.status} />
              </Stack>
              <Stack>
                <Typography variant="caption" color="text.secondary">
                  {t("tracking.route")}
                </Typography>
                <Typography>
                  {result.data.originCity} - {result.data.destinationCity}
                </Typography>
              </Stack>
              <Stack>
                <Typography variant="caption" color="text.secondary">
                  {t("tracking.estimated")}
                </Typography>
                <Typography>{result.data.estimatedDelivery ?? "-"}</Typography>
              </Stack>
            </Stack>
            <Stack spacing={1.5}>
              {result.data.events.map((event) => (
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
          </CardContent>
        </Card>
      ) : null}
    </Page>
  );
}
