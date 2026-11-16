import type { ReactNode } from "react";
import { Alert, Card, Chip, Skeleton, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PlatformHealth } from "@logistics/api-client";
import { formatNumber } from "@logistics/i18n";
import { durationParts, splitBytes } from "./health.ts";

export function HealthCard({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: "success" | "warning" | "error";
}) {
  return (
    <Card
      sx={{
        p: 2,
        minWidth: 0,
        maxWidth: "100%",
        borderLeft: 4,
        borderColor: tone ? `${tone}.main` : "divider",
      }}
    >
      {children}
    </Card>
  );
}

export function SystemHealthLoading() {
  const { t } = useTranslation();
  return (
    <HealthCard>
      <Typography variant="subtitle2">{t("audit.healthTitle")}</Typography>
      <Stack direction="row" spacing={2} sx={{ mt: 1.5 }}>
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} variant="rounded" width={90} height={36} />
        ))}
      </Stack>
    </HealthCard>
  );
}

export function SystemHealthError({ status }: { status: number | null }) {
  const { t } = useTranslation();
  return (
    <HealthCard tone="error">
      <Typography variant="subtitle2">{t("audit.healthTitle")}</Typography>
      <Alert severity="error" sx={{ mt: 1.5 }}>
        <Typography variant="body2">{t("audit.healthError")}</Typography>
        <Typography variant="caption">
          {status ? t("audit.healthErrorStatus", { status }) : t("audit.healthErrorHint")}
        </Typography>
      </Alert>
    </HealthCard>
  );
}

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
    <HealthCard tone={statusColor}>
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
    </HealthCard>
  );
}
