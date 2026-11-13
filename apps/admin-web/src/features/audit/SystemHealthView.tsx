import { Alert, Card, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PlatformHealth } from "@logistics/api-client";
import { formatNumber } from "@logistics/i18n";
import { durationParts, splitBytes } from "./health.ts";

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Stack spacing={0.25}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2">{value}</Typography>
    </Stack>
  );
}

export default function SystemHealthView({ health }: { health: PlatformHealth }) {
  const { t, i18n } = useTranslation();
  const statusColor =
    health.status === "ok" ? "success" : health.status === "degraded" ? "warning" : "error";
  const storage = splitBytes(health.storage.usedBytes ?? 0);
  const uptime = durationParts(health.uptimeSeconds);
  const unavailable = t("audit.healthUnavailable");
  const latency = health.database.ok
    ? t("audit.healthMs", {
        value: formatNumber(health.database.latencyMs, {
          locale: i18n.language,
          maximumFractionDigits: 1,
        }),
      })
    : unavailable;
  const pending =
    health.outbox.pending === null
      ? unavailable
      : formatNumber(health.outbox.pending, { locale: i18n.language });
  const oldest =
    health.outbox.oldestAgeSeconds === null
      ? unavailable
      : t("audit.healthSeconds", {
          value: formatNumber(health.outbox.oldestAgeSeconds, { locale: i18n.language }),
        });
  const used =
    health.storage.usedBytes === null
      ? unavailable
      : t("audit.healthBytes", {
          value: formatNumber(storage.value, {
            locale: i18n.language,
            maximumFractionDigits: 1,
          }),
          unit: storage.unit,
        });
  const files =
    health.storage.fileCount === null
      ? unavailable
      : formatNumber(health.storage.fileCount, { locale: i18n.language });

  return (
    <Card
      sx={{
        p: 2,
        minWidth: 0,
        maxWidth: "100%",
        borderLeft: 4,
        borderColor: `${statusColor}.main`,
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle2">{t("audit.healthTitle")}</Typography>
        <Chip
          size="small"
          variant="outlined"
          color={statusColor}
          label={t(`audit.healthStatus.${health.status}`)}
        />
      </Stack>
      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
        <Metric label={t("audit.healthLatency")} value={latency} />
        <Metric label={t("audit.healthPending")} value={pending} />
        <Metric label={t("audit.healthOldest")} value={oldest} />
        <Metric label={t("audit.healthStorage")} value={used} />
        <Metric label={t("audit.healthFiles")} value={files} />
        <Metric
          label={t("audit.healthUptime")}
          value={t("audit.healthDuration", {
            days: uptime.days,
            hours: uptime.hours,
            minutes: uptime.minutes,
          })}
        />
      </Stack>
      {health.issues.length > 0 ? (
        <Alert severity={health.status === "unhealthy" ? "error" : "warning"} sx={{ mt: 1.5 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="body2">{t("audit.healthIssues")}:</Typography>
            {health.issues.map((issue) => (
              <Chip
                key={issue}
                size="small"
                label={t(`audit.healthIssue.${issue}`, { defaultValue: issue })}
              />
            ))}
          </Stack>
        </Alert>
      ) : null}
    </Card>
  );
}
