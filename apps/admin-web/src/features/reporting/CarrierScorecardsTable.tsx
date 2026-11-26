import {
  Card,
  Chip,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@logistics/i18n";
import type { CarrierScorecardRow } from "./carrier-scorecards.ts";
import { contractState, formatTransitHours } from "../transport/scorecard.ts";

export interface CarrierScorecardsTableProps {
  rows: readonly CarrierScorecardRow[];
}

export default function CarrierScorecardsTable({ rows }: CarrierScorecardsTableProps) {
  const { t, i18n } = useTranslation();

  const count = (value: number | undefined) =>
    value === undefined ? "-" : formatNumber(value, { locale: i18n.language });

  const hours = (value: number | null | undefined) => {
    if (value === undefined || value === null) return "-";
    const formatted = formatTransitHours(value, i18n.language);
    return formatted === null ? "-" : t("reporting.carrierScorecardHours", { hours: formatted });
  };

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
        <Table stickyHeader size="small" sx={{ minWidth: 1040 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("reporting.carrier")}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.carrierScorecardTotal")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.carrierScorecardDelivered")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.carrierScorecardExceptions")}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.carrierScorecardAverageTransit")}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("reporting.contractNo")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("reporting.contractValidTo")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.contractStatus")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map(({ carrier, scorecard, failed }) => {
              const state = scorecard ? contractState(scorecard) : null;
              return (
                <TableRow key={carrier.id}>
                  <TableCell>
                    <Stack spacing={0.25} alignItems="flex-start">
                      <Typography variant="body2">{carrier.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {carrier.code}
                      </Typography>
                      {failed ? (
                        <Chip
                          size="small"
                          variant="outlined"
                          color="warning"
                          label={t("reporting.carrierScorecardUnavailable")}
                        />
                      ) : null}
                    </Stack>
                  </TableCell>
                  <TableCell align="right">{count(scorecard?.totalWaybills)}</TableCell>
                  <TableCell align="right">{count(scorecard?.deliveredWaybills)}</TableCell>
                  <TableCell align="right">{count(scorecard?.exceptionWaybills)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {hours(scorecard?.averageTransitHours)}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{scorecard?.contractNo ?? "-"}</TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                    {scorecard?.contractValidTo ?? "-"}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                    {state === "none" ? (
                      <Typography variant="body2" color="text.secondary">
                        {t("reporting.contractNone")}
                      </Typography>
                    ) : state === "active" || state === "inactive" ? (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={state === "active" ? "success" : "error"}
                        label={t(
                          state === "active"
                            ? "reporting.contractActive"
                            : "reporting.contractInactive",
                        )}
                      />
                    ) : (
                      "-"
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
