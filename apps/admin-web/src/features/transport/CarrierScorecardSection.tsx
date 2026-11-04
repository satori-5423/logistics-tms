import { Alert, Box, Chip, Divider, Stack, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@logistics/i18n";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "./errors.ts";
import { contractState, formatTransitHours } from "./scorecard.ts";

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

export default function CarrierScorecardSection({ carrierId }: { carrierId: string }) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();

  const scorecard = useQuery({
    queryKey: ["transport", "scorecard", carrierId],
    queryFn: () => api.tracking.scorecard(carrierId),
  });

  if (scorecard.isLoading) return <LoadingBlock height={100} />;
  if (scorecard.isError) {
    return isForbidden(scorecard.error) ? (
      <Alert severity="warning">{t("common.noPermission")}</Alert>
    ) : (
      <ErrorBlock error={scorecard.error} />
    );
  }

  const data = scorecard.data;
  if (!data) return null;

  const state = contractState(data);
  const hours = formatTransitHours(data.averageTransitHours, i18n.language);

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
        <Metric
          label={t("transport.scorecardTotal")}
          value={formatNumber(data.totalWaybills, { locale: i18n.language })}
        />
        <Metric
          label={t("transport.scorecardDelivered")}
          value={formatNumber(data.deliveredWaybills, { locale: i18n.language })}
        />
        <Metric
          label={t("transport.scorecardExceptions")}
          value={formatNumber(data.exceptionWaybills, { locale: i18n.language })}
        />
        <Metric
          label={t("transport.scorecardAverageTransit")}
          value={hours ? t("transport.scorecardHours", { hours }) : "-"}
        />
      </Stack>
      <Divider />
      {state === "none" ? (
        <Typography variant="body2" color="text.secondary">
          {t("transport.noContract")}
        </Typography>
      ) : (
        <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap alignItems="center">
          <Metric label={t("transport.contractNo")} value={data.contractNo ?? "-"} />
          <Metric label={t("transport.contractValidTo")} value={data.contractValidTo ?? "-"} />
          <Box>
            <Chip
              size="small"
              variant="outlined"
              color={state === "active" ? "success" : "error"}
              label={t(
                state === "active" ? "transport.contractActive" : "transport.contractInactive",
              )}
            />
          </Box>
        </Stack>
      )}
    </Stack>
  );
}
