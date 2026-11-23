import { useState } from "react";
import {
  Alert,
  Button,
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { SurchargeRule } from "@logistics/api-client";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { fetchAllCustomers } from "./aging.ts";
import CreateIndexRateDialog from "./CreateIndexRateDialog.tsx";
import CreateSurchargeDialog from "./CreateSurchargeDialog.tsx";
import SurchargeArchiveDialog from "./SurchargeArchiveDialog.tsx";
import { formatPercentBp, surchargeRoute } from "./surcharges.ts";
import SurchargeValue from "./SurchargeValue.tsx";
import { customerLabel } from "./lookup.ts";

export default function SurchargesPanel() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(principal, "billing:write");
  const [surchargeOpen, setSurchargeOpen] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<SurchargeRule | null>(null);
  const [archivedNotice, setArchivedNotice] = useState(false);

  const surcharges = useQuery({ queryKey: ["surcharges"], queryFn: () => api.surcharges.list() });
  const indexRates = useQuery({ queryKey: ["indexRates"], queryFn: () => api.indexRates.list() });
  const customers = useQuery({
    queryKey: ["customers", "all"],
    queryFn: () => fetchAllCustomers((query) => api.mdm.listCustomers(query)),
  });

  const archive = useMutation({
    mutationFn: (rule: SurchargeRule) => api.surcharges.archive(rule.id),
    onSuccess: async () => {
      setArchiveTarget(null);
      setArchivedNotice(true);
      await queryClient.invalidateQueries({ queryKey: ["surcharges"] });
    },
  });

  const customerName = (customerId: string | null) =>
    customerLabel(customers.data ?? [], customerId);

  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="flex-end" spacing={1}>
        {canWrite ? (
          <>
            <Button variant="contained" onClick={() => setSurchargeOpen(true)}>
              {t("billing.createSurcharge")}
            </Button>
            <Button variant="outlined" onClick={() => setIndexOpen(true)}>
              {t("billing.createIndexRate")}
            </Button>
          </>
        ) : null}
      </Stack>

      {archivedNotice ? (
        <Alert severity="success">{t("billing.surchargeArchived")}</Alert>
      ) : null}
      <Typography variant="subtitle2">{t("billing.surcharges")}</Typography>
      {surcharges.isError ? (
        <ErrorBlock error={surcharges.error} />
      ) : surcharges.isLoading ? (
        <LoadingBlock />
      ) : (surcharges.data?.items.length ?? 0) === 0 ? (
        <EmptyState title={t("billing.surchargesEmpty")} minHeight={100} />
      ) : (
        <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
          <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
            <Table size="small" sx={{ minWidth: 940 }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("billing.surchargeKindLabel")}</TableCell>
                  <TableCell>{t("billing.customer")}</TableCell>
                  <TableCell>{t("billing.route")}</TableCell>
                  <TableCell>{t("billing.surchargeValue")}</TableCell>
                  <TableCell>{t("billing.effectivePeriod")}</TableCell>
                  <TableCell>{t("billing.status")}</TableCell>
                  {canWrite ? <TableCell /> : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {surcharges.data?.items.map((rule) => (
                  <TableRow key={rule.id}>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={rule.kind === "FIXED" ? "info" : "warning"}
                        label={t(`billing.surchargeKind.${rule.kind}`)}
                      />
                    </TableCell>
                    <TableCell>{customerName(rule.customerId)}</TableCell>
                    <TableCell>{surchargeRoute(rule.originCity, rule.destinationCity)}</TableCell>
                    <TableCell>
                      <SurchargeValue rule={rule} />
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      {rule.validFrom ?? "-"} - {rule.validTo ?? "-"}
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={rule.active ? "success" : "default"}
                        label={t(rule.active ? "billing.active" : "billing.inactive")}
                      />
                    </TableCell>
                    {canWrite ? (
                      <TableCell align="right">
                        {rule.active ? (
                          <Button
                            size="small"
                            onClick={() => {
                              setArchivedNotice(false);
                              setArchiveTarget(rule);
                            }}
                            disabled={archive.isPending}
                          >
                            {t("billing.archive")}
                          </Button>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {archive.isError ? <ErrorBlock error={archive.error} /> : null}

      <Typography variant="subtitle2">{t("billing.indexRates")}</Typography>
      {indexRates.isError ? (
        <ErrorBlock error={indexRates.error} />
      ) : indexRates.isLoading ? (
        <LoadingBlock />
      ) : (indexRates.data?.items.length ?? 0) === 0 ? (
        <EmptyState title={t("billing.indexRatesEmpty")} minHeight={100} />
      ) : (
        <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
          <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
            <Table size="small" sx={{ minWidth: 520 }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("billing.indexName")}</TableCell>
                  <TableCell>{t("billing.indexPeriod")}</TableCell>
                  <TableCell align="right">{t("billing.indexPercent")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {indexRates.data?.items.map((rate) => (
                  <TableRow key={rate.id}>
                    <TableCell>{rate.name}</TableCell>
                    <TableCell>{rate.period}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatPercentBp(rate.percentBp, i18n.language) ?? "-"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}

      {!canWrite ? <Alert severity="info">{t("billing.readOnlySurcharges")}</Alert> : null}

      <SurchargeArchiveDialog
        open={archiveTarget !== null}
        busy={archive.isPending}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => archive.mutate(archiveTarget!)}
      />
      <CreateSurchargeDialog
        open={surchargeOpen}
        customers={customers.data ?? []}
        indexRates={indexRates.data?.items ?? []}
        onClose={() => setSurchargeOpen(false)}
      />
      <CreateIndexRateDialog open={indexOpen} onClose={() => setIndexOpen(false)} />
    </Stack>
  );
}
